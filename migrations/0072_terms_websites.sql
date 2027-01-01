-- Three more sections for the terms (AGB): the customer's cooperation, rights of use for
-- websites, and third-party services and ongoing maintenance. Appended to the text as it
-- stands, so that changes made in the settings are kept. Skipped when the terms were emptied
-- or already have a section 5.
UPDATE company_settings SET terms_date = '2027-01-01', terms_text = CONCAT(TRIM(TRAILING '\n' FROM terms_text), '

# 5. Ihre Mitwirkung
Bitte geben Sie uns rechtzeitig die Informationen, Zugänge und Inhalte, die wir für den Auftrag brauchen. Fehlen sie, verschieben sich vereinbarte Termine um die dadurch entstandene Verzögerung. Geben Sie uns nur Texte, Bilder und andere Inhalte, die Sie verwenden dürfen. Machen Dritte gegen uns Ansprüche geltend, weil Sie diese Pflicht schuldhaft verletzt haben, ersetzen Sie uns den daraus entstehenden Schaden. Eine rechtliche Prüfung Ihrer Inhalte, zum Beispiel von Impressum und Datenschutzerklärung, gehört nicht zu unserem Auftrag.

# 6. Nutzungsrechte an Webseiten
Sobald Sie die Webseite vollständig bezahlt haben, dürfen Sie sie zeitlich und räumlich unbegrenzt nutzen, ändern und durch andere ändern lassen. Bis dahin dürfen Sie sie nur zum Testen und Prüfen verwenden. Bausteine, die wir allgemein einsetzen, dürfen wir auch für andere Kunden verwenden. Für Software, Schriften und Bilder von Dritten gelten deren Lizenzbedingungen.

# 7. Fremdleistungen und laufende Pflege
Kosten für Leistungen Dritter, zum Beispiel Hosting, Domain oder Lizenzen, sind nur enthalten, wenn das vereinbart ist. Auf solche Kosten weisen wir Sie vorher hin. Laufende Pflege, Updates und Datensicherungen nach der Übergabe gehören nur zum Auftrag, wenn sie vereinbart sind. Ihre gesetzlichen Rechte bei Mängeln und, wenn Sie Verbraucher sind, auf Aktualisierungen bleiben unberührt.')
WHERE id = 1 AND terms_text LIKE '%# 4. %' AND terms_text NOT LIKE '%# 5. %';
