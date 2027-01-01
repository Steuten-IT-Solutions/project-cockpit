<?php

declare(strict_types=1);

namespace Cockpit\Invoicing;

/**
 * The withdrawal notice (Widerrufsbelehrung) for consumers, attached to quotes and order
 * confirmations for private customers and printable for orders placed at their home.
 *
 * Page 1 is the statutory model (Anlage 1 zu Art. 246a § 1 Abs. 2 Satz 2 EGBGB, as amended on
 * 19 June 2026) filled in for services: notes 1a, 2 and 6, and note 3 (online withdrawal function,
 * § 356a BGB) when the contract is concluded on the page behind a link ($onlineUrl). Page 2 is the statutory form (Anlage 2).
 * Only the exact model text counts as a correct notice, so NEVER reword these two pages; compare
 * them with the law when it changes. Page 3 is our own: the consumer's request to start before the
 * period ends (§ 356 Abs. 5, § 357a Abs. 2 BGB), without which work done is not paid after a withdrawal.
 */
final class WithdrawalPdf
{
    /** @param array{data: string, type: string}|null $logo */
    public static function render(Party $seller, string $fontDir, ?array $logo = null, ?string $onlineUrl = null): string
    {
        $words = new Texts('de');
        $owner = $seller->separateOwner();
        $address = array_filter([$seller->name, $owner !== null ? $words->get('owner', $owner) : null, $seller->street, "{$seller->postcode} {$seller->city}"]);
        $contact = implode(', ', [
            ...$address,
            ...($seller->phone !== null ? ["Telefon: {$seller->phone}"] : []),
            ...($seller->email !== null ? ["E-Mail: {$seller->email}"] : []),
        ]);

        $pdf = new TextPdf('Widerrufsbelehrung', $seller->name, implode(' · ', $address), $fontDir, $logo);
        $pdf->title('Widerrufsbelehrung');
        $pdf->heading('Widerrufsrecht');
        foreach ([
            'Sie haben das Recht, binnen vierzehn Tagen ohne Angabe von Gründen diesen Vertrag zu widerrufen.',
            'Die Widerrufsfrist beträgt vierzehn Tage ab dem Tag des Vertragsabschlusses.',
            "Um Ihr Widerrufsrecht auszuüben, müssen Sie uns ($contact) mittels einer eindeutigen Erklärung (z. B. ein mit der Post versandter Brief oder eine E-Mail) über Ihren Entschluss, diesen Vertrag zu widerrufen, informieren. Sie können dafür das beigefügte Muster-Widerrufsformular verwenden, das jedoch nicht vorgeschrieben ist."
                . ($onlineUrl === null ? '' : " Sie können Ihr Widerrufsrecht auch online unter $onlineUrl ausüben. Wenn Sie diese Online-Funktion nutzen, übermitteln wir Ihnen auf einem dauerhaften Datenträger (z. B. durch eine E-Mail) unverzüglich eine Eingangsbestätigung mit Informationen zum Inhalt der Widerrufserklärung sowie dem Datum und der Uhrzeit ihres Eingangs."),
            'Zur Wahrung der Widerrufsfrist reicht es aus, dass Sie die Mitteilung über die Ausübung des Widerrufsrechts vor Ablauf der Widerrufsfrist absenden.',
        ] as $paragraph) {
            $pdf->paragraph($paragraph);
            $pdf->Ln(2);
        }
        $pdf->heading('Folgen des Widerrufs');
        foreach ([
            'Wenn Sie diesen Vertrag widerrufen, haben wir Ihnen alle Zahlungen, die wir von Ihnen erhalten haben, einschließlich der Lieferkosten (mit Ausnahme der zusätzlichen Kosten, die sich daraus ergeben, dass Sie eine andere Art der Lieferung als die von uns angebotene, günstigste Standardlieferung gewählt haben), unverzüglich und spätestens binnen vierzehn Tagen ab dem Tag zurückzuzahlen, an dem die Mitteilung über Ihren Widerruf dieses Vertrags bei uns eingegangen ist. Für diese Rückzahlung verwenden wir dasselbe Zahlungsmittel, das Sie bei der ursprünglichen Transaktion eingesetzt haben, es sei denn, mit Ihnen wurde ausdrücklich etwas anderes vereinbart; in keinem Fall werden Ihnen wegen dieser Rückzahlung Entgelte berechnet.',
            'Haben Sie verlangt, dass die Dienstleistungen während der Widerrufsfrist beginnen soll, so haben Sie uns einen angemessenen Betrag zu zahlen, der dem Anteil der bis zu dem Zeitpunkt, zu dem Sie uns von der Ausübung des Widerrufsrechts hinsichtlich dieses Vertrags unterrichten, bereits erbrachten Dienstleistungen im Vergleich zum Gesamtumfang der im Vertrag vorgesehenen Dienstleistungen entspricht.',
        ] as $paragraph) {
            $pdf->paragraph($paragraph);
            $pdf->Ln(2);
        }

        $pdf->AddPage();
        $pdf->title('Muster-Widerrufsformular');
        $pdf->Ln(2);
        $pdf->paragraph('(Wenn Sie den Vertrag widerrufen wollen, dann füllen Sie bitte dieses Formular aus und senden Sie es zurück.)');
        $pdf->Ln(4);
        $pdf->paragraph('– An ' . implode(', ', [...$address, ...($seller->email !== null ? [$seller->email] : [])]) . ':');
        $pdf->Ln(4);
        foreach ([
            '– Hiermit widerrufe(n) ich/wir (*) den von mir/uns (*) abgeschlossenen Vertrag über den Kauf der folgenden Waren (*)/die Erbringung der folgenden Dienstleistung (*)',
            '– Bestellt am (*)/erhalten am (*)',
            '– Name des/der Verbraucher(s)',
            '– Anschrift des/der Verbraucher(s)',
            '– Unterschrift des/der Verbraucher(s) (nur bei Mitteilung auf Papier)',
            '– Datum',
        ] as $label) {
            $pdf->field($label);
            $pdf->Ln(3);
        }
        $pdf->paragraph('(*) Unzutreffendes streichen.');

        $pdf->AddPage();
        $pdf->title('Beginn vor Ablauf der Widerrufsfrist');
        $pdf->Ln(2);
        $pdf->paragraph('Bitte nur ausfüllen, wenn wir schon während der vierzehntägigen Widerrufsfrist beginnen sollen. Sie können uns diese Seite ausgefüllt zurückgeben oder uns die Erklärung mit ihrem Wortlaut per E-Mail schicken.');
        $pdf->heading('Ihre Erklärung');
        foreach ([
            'Ich verlange ausdrücklich, dass Sie mit der beauftragten Dienstleistung beginnen, bevor die Widerrufsfrist abgelaufen ist.',
            'Mir ist bekannt, dass ich einen angemessenen Betrag für die bis zum Widerruf erbrachten Leistungen zahlen muss, wenn ich den Vertrag widerrufe.',
            'Mir ist auch bekannt, dass mein Widerrufsrecht erlischt, wenn Sie die Dienstleistung vollständig erbracht haben.',
        ] as $paragraph) {
            $pdf->paragraph($paragraph);
            $pdf->Ln(2);
        }
        $pdf->Ln(2);
        foreach (['Beauftragte Dienstleistung', 'Name und Anschrift', 'Datum und Unterschrift (Unterschrift nur auf Papier)'] as $label) {
            $pdf->field($label);
            $pdf->Ln(3);
        }
        $pdf->heading('Wann kein Widerrufsrecht besteht');
        $pdf->paragraph('Haben Sie uns ausdrücklich aufgefordert, Sie aufzusuchen, um dringende Reparatur- oder Instandhaltungsarbeiten vorzunehmen, besteht dafür kein Widerrufsrecht. Für weitere Dienstleistungen bei diesem Besuch, die Sie nicht ausdrücklich verlangt haben, bleibt es bestehen.');

        return $pdf->Output('S');
    }
}
