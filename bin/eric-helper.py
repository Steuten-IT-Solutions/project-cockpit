#!/usr/bin/env python3
"""Calls ERiC, the library of the German tax administration for ELSTER, for the Nuxt cockpit.

The cockpit (app/server/lib/erp/eric.ts) starts this script once per request with
"python3 -I bin/eric-helper.py" and writes one JSON object to its standard input:

    {"action": "version"}
    {"action": "offices"}
    {"action": "taxnumber", "taxNumber": "133/8150/8159", "taxOffice": "5133"}
    {"action": "validate", "xml": "...", "dataType": "UStVA_2026", "print": true}
    {"action": "send", "xml": "...", "dataType": "UStVA_2026", "certificate": "<base64 .pfx>", "pin": "..."}

It answers with one JSON object on standard output: {"rc": 0, "text": ..., "result": ..., "server": ...,
"pdf": <base64 or null>}. The PIN only travels through the pipe, never as an argument (visible to
other users in the process list) and never into a file.

ERiC itself is NOT part of this repository: its licence forbids passing it on. The server step
"cockpit-setup eric <archive>" (bin/server-setup.sh) installs it to ERIC_HOME. Running ERiC in a
process of its own keeps a crash of the native library away from the cockpit's Node server.
"""

import base64
import ctypes
import json
import os
import shutil
import sys
import tempfile
import time
import xml.etree.ElementTree as ElementTree

ERIC_HOME = os.environ.get("ERIC_HOME", "/opt/eric/current")
LOG_ROOT = os.environ.get("ERIC_LOG_DIR", "/var/lib/cockpit/eric-log")
# How long ERiC's log files are kept. The licence (§ 15) asks to tell the user that they exist and
# to delete them; they can contain parts of the transmitted data.
LOG_DAYS = int(os.environ.get("ERIC_LOG_DAYS", "90"))

ERIC_VALIDIERE = 2
ERIC_SENDE = 4
ERIC_DRUCKE = 32
ERIC_PRUEFE_HINWEISE = 128


class Crypto(ctypes.Structure):
    _fields_ = [("version", ctypes.c_uint32), ("zertifikatHandle", ctypes.c_uint32), ("pin", ctypes.c_char_p)]


class Print(ctypes.Structure):
    _fields_ = [
        ("version", ctypes.c_uint32), ("vorschau", ctypes.c_uint32), ("duplexDruck", ctypes.c_uint32),
        ("pdfName", ctypes.c_char_p), ("fussText", ctypes.c_char_p),
        ("pdfCallback", ctypes.c_void_p), ("pdfCallbackBenutzerdaten", ctypes.c_void_p),
    ]


def clean_logs():
    """Deletes the log folders of earlier runs that are older than LOG_DAYS."""
    os.makedirs(LOG_ROOT, mode=0o700, exist_ok=True)
    limit = time.time() - LOG_DAYS * 86400
    for name in os.listdir(LOG_ROOT):
        path = os.path.join(LOG_ROOT, name)
        if os.path.isdir(path) and os.path.getmtime(path) < limit:
            shutil.rmtree(path, ignore_errors=True)


def main():
    request = json.load(sys.stdin)
    action = request.get("action")
    lib_dir = os.path.join(ERIC_HOME, "lib")
    if not os.path.isfile(os.path.join(lib_dir, "libericapi.so")):
        # Not installed: the cockpit answers with a hint to "cockpit-setup eric".
        print(json.dumps({"rc": -2, "text": "ERiC is not installed", "result": "", "server": "", "pdf": None}))
        return
    clean_logs()
    # One log folder per run, so old runs can be deleted on time.
    log_dir = tempfile.mkdtemp(prefix=time.strftime("%Y%m%d-%H%M%S-"), dir=LOG_ROOT)

    lib = ctypes.CDLL(os.path.join(lib_dir, "libericapi.so"))
    lib.EricRueckgabepufferErzeugen.restype = ctypes.c_void_p
    lib.EricRueckgabepufferInhalt.restype = ctypes.c_char_p
    lib.EricRueckgabepufferInhalt.argtypes = [ctypes.c_void_p]
    lib.EricRueckgabepufferFreigeben.argtypes = [ctypes.c_void_p]
    lib.EricHoleFehlerText.argtypes = [ctypes.c_int, ctypes.c_void_p]
    lib.EricBearbeiteVorgang.argtypes = [ctypes.c_char_p, ctypes.c_char_p, ctypes.c_uint32, ctypes.c_void_p,
                                         ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p]
    lib.EricMakeElsterStnr.argtypes = [ctypes.c_char_p, ctypes.c_char_p, ctypes.c_char_p, ctypes.c_void_p]
    lib.EricVersion.argtypes = [ctypes.c_void_p]
    lib.EricHoleFinanzamtLandNummern.argtypes = [ctypes.c_void_p]
    lib.EricHoleFinanzaemter.argtypes = [ctypes.c_char_p, ctypes.c_void_p]
    lib.EricHoleFinanzamtsdaten.argtypes = [ctypes.c_char_p, ctypes.c_void_p]
    lib.EricZertifikatOeffnenAusBytes.argtypes = [ctypes.POINTER(ctypes.c_uint32), ctypes.c_char_p, ctypes.c_uint32, ctypes.c_char_p]
    lib.EricCloseHandleToCertificate.argtypes = [ctypes.c_uint32]

    buffers = []

    def buffer():
        handle = lib.EricRueckgabepufferErzeugen()
        buffers.append(handle)
        return handle

    def content(handle):
        return (lib.EricRueckgabepufferInhalt(handle) or b"").decode("utf-8", "replace")

    def error_text(rc):
        handle = buffer()
        lib.EricHoleFehlerText(rc, handle)
        return content(handle)

    answer = {"rc": 0, "text": "", "result": "", "server": "", "pdf": None}
    rc = lib.EricInitialisiere(os.path.join(lib_dir, "plugins").encode(), log_dir.encode())
    if rc != 0:
        answer.update(rc=rc, text=error_text(rc))
        print(json.dumps(answer))
        return
    certificate = None
    try:
        if action == "version":
            result = buffer()
            rc = lib.EricVersion(result)
            answer.update(rc=rc, result=content(result))
        elif action == "offices":
            # All tax offices as [{"id": "5133", "name": "Düsseldorf-Mitte", "state": "Nordrhein-Westfalen"}].
            states = buffer()
            rc = lib.EricHoleFinanzamtLandNummern(states)
            offices = []
            for state in ElementTree.fromstring(content(states).encode()).iter() if rc == 0 else []:
                if not state.tag.endswith("}FinanzamtLand"):
                    continue
                number = next((c.text for c in state if c.tag.endswith("FinanzamtLandNummer")), None)
                name = next((c.text for c in state if c.tag.endswith("Name")), "")
                if not number:
                    continue
                list_buffer = buffer()
                if lib.EricHoleFinanzaemter(number.encode(), list_buffer) != 0:
                    continue
                for office in ElementTree.fromstring(content(list_buffer).encode()).iter():
                    if office.tag.endswith("}Finanzamt"):
                        office_id = next((c.text for c in office if c.tag.endswith("BuFaNummer")), None)
                        office_name = next((c.text for c in office if c.tag.endswith("Name")), "")
                        if office_id:
                            offices.append({"id": office_id, "name": office_name, "state": name})
            answer.update(rc=rc, result=offices)
        elif action == "office":
            # Address and bank accounts of one tax office as ERiC knows them (XML), for the transfer
            # of the tax. Test offices have no data (rc ERIC_GLOBAL_KEINE_DATEN_VORHANDEN).
            result = buffer()
            rc = lib.EricHoleFinanzamtsdaten(request["taxOffice"].encode(), result)
            answer.update(rc=rc, result=content(result))
        elif action == "taxnumber":
            # The number as printed on letters of the tax office into the 13-digit ELSTER format;
            # ERiC also checks it (check digit). The tax office is needed for all federal states.
            result = buffer()
            rc = lib.EricMakeElsterStnr(request["taxNumber"].encode(), None, request["taxOffice"].encode(), result)
            answer.update(rc=rc, result=content(result))
        elif action in ("validate", "send"):
            flags = ERIC_VALIDIERE | ERIC_PRUEFE_HINWEISE if action == "validate" else ERIC_SENDE
            crypto = None
            if action == "send":
                pkcs12 = base64.b64decode(request["certificate"])
                pin = request["pin"].encode()
                handle = ctypes.c_uint32()
                rc = lib.EricZertifikatOeffnenAusBytes(ctypes.byref(handle), pkcs12, len(pkcs12), pin)
                if rc != 0:
                    answer.update(rc=rc, text=error_text(rc))
                    print(json.dumps(answer))
                    return
                certificate = handle.value
                crypto = Crypto(3, certificate, pin)
            pdf_path = None
            printing = None
            if request.get("print"):
                flags |= ERIC_DRUCKE
                pdf_path = os.path.join(log_dir, "protokoll.pdf")
                # A preview when only checking, the real transmission protocol when sending.
                printing = Print(4, 1 if action == "validate" else 0, 0, pdf_path.encode(), None, None, None)
            result, server = buffer(), buffer()
            rc = lib.EricBearbeiteVorgang(request["xml"].encode("utf-8"), request["dataType"].encode(), flags,
                                          ctypes.byref(printing) if printing else None,
                                          ctypes.byref(crypto) if crypto else None, result, server)
            answer.update(rc=rc, result=content(result), server=content(server))
            if pdf_path and os.path.exists(pdf_path):
                with open(pdf_path, "rb") as file:
                    answer["pdf"] = base64.b64encode(file.read()).decode()
                os.remove(pdf_path)
        else:
            answer.update(rc=-1, text="unknown action")
        if rc != 0 and not answer["text"]:
            answer["text"] = error_text(rc)
    finally:
        if certificate is not None:
            lib.EricCloseHandleToCertificate(certificate)
        for handle in buffers:
            lib.EricRueckgabepufferFreigeben(handle)
        lib.EricBeende()
    print(json.dumps(answer))


if __name__ == "__main__":
    main()
