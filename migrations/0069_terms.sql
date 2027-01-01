-- General terms and conditions (AGB), sent as a PDF of their own with every quote and order
-- confirmation. The text is edited under Settings → E-Mail; empty: nothing is attached.
-- A line starting with "# " is printed as a heading. terms_date ("Stand") is the day of the
-- last change of the text and is set when the settings are saved.
ALTER TABLE company_settings
    ADD COLUMN terms_text TEXT NULL,
    ADD COLUMN terms_date DATE NULL;

-- The terms as sent with an issued quote or order, so that it stays provable which version
-- the customer got. An order made from a quote takes over the quote's terms.
CREATE TABLE sales_terms (
    document_id INT UNSIGNED NOT NULL PRIMARY KEY,
    terms_date DATE NOT NULL,
    content LONGBLOB NOT NULL,
    sha256 CHAR(64) NOT NULL,
    created_at DATETIME NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TRIGGER sales_terms_keep_update BEFORE UPDATE ON sales_terms FOR EACH ROW BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Issued documents cannot be changed.'; END;
CREATE TRIGGER sales_terms_keep_delete BEFORE DELETE ON sales_terms FOR EACH ROW BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Issued documents cannot be deleted.'; END;

UPDATE company_settings SET terms_date = '2027-01-01', terms_text = '# 1. Geltung
Diese Bedingungen gelten für unsere Leistungen, insbesondere Beratung, IT-Support und Webseiten. Für die Vereins-App gelten eigene Vertragsbedingungen. Individuelle Vereinbarungen gehen diesen Bedingungen vor.

# 2. Haftung
(1) Wir haften unbeschränkt bei Vorsatz und grober Fahrlässigkeit, bei der Verletzung von Leben, Körper oder Gesundheit sowie, soweit wir einen Mangel arglistig verschwiegen oder eine Garantie übernommen haben. Zwingende gesetzliche Ansprüche, zum Beispiel nach dem Produkthaftungsgesetz oder Art. 82 DSGVO, bleiben unberührt.

(2) Verletzen wir leicht fahrlässig eine wesentliche Vertragspflicht, ist unser Schadensersatz auf den Schaden begrenzt, der bei Vertragsschluss vorhersehbar und für diese Art von Vertrag typisch ist. Wesentlich sind Pflichten, deren Erfüllung die ordnungsgemäße Durchführung des Vertrags erst möglich macht und auf deren Einhaltung Sie regelmäßig vertrauen dürfen.

(3) Im Übrigen haften wir bei leichter Fahrlässigkeit nicht auf Schadensersatz.

(4) Ihre anderen gesetzlichen Rechte, zum Beispiel auf Nacherfüllung, Minderung, Rücktritt oder Kündigung, bleiben unberührt.

(5) Die Absätze 1 bis 3 gelten auch für die Haftung unserer Mitarbeiter und Erfüllungsgehilfen.

# 3. Datenverlust bei Unternehmern
Dieser Abschnitt gilt nur, wenn Sie den Vertrag als Unternehmer (§ 14 BGB) schließen, nicht für Verbraucher und Vereine. Gehen in den Fällen von Ziffer 2 Absatz 2 Daten verloren, ersetzen wir nur den Aufwand, der auch bei einer regelmäßigen und dem Risiko angemessenen Datensicherung durch Sie für die Wiederherstellung nötig gewesen wäre. Das gilt nicht, soweit die Datensicherung zu unseren Aufgaben gehört oder Sie die Daten aus Gründen, die wir zu vertreten haben, nicht sichern konnten.

# 4. Hinweis zur Datensicherung
Bitte sichern Sie Ihre Daten, bevor wir mit der Arbeit beginnen. Wenn Sie dabei Hilfe brauchen, sagen Sie uns bitte vorher Bescheid.' WHERE id = 1;
