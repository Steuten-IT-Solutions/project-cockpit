// Texts and fixed values for sending the VAT return over ELSTER, shared by the page and the server.

/**
 * The privacy notice of the tax administration that the ERiC licence (§ 5 Nr. 2) requires to show
 * before the software is used, word for word.
 */
export const ELSTER_PRIVACY_NOTICE = 'Mit dieser Software werden personenbezogene Daten im Sinne des Art. 4 Nr. 1 Datenschutzgrundverordnung (DSGVO) und Art. 9 Abs. 1 DSGVO zum Zwecke der Verarbeitung erhoben. Neben den reinen Daten, die zur Steuerveranlagung benötigt werden, erhebt die Software Daten über die Art des Betriebssystems des Nutzers und übermittelt diese an die Finanzverwaltung. Diese Daten werden benötigt, um die ordnungsgemäße Verarbeitung der Daten sicherzustellen und Fehlern im Verarbeitungsprozess vorzubeugen. Die Nutzung der Daten erfolgt im Rahmen des Art. 6 Abs. 1 UAbs. 1 Buchst. e i.V.m. Abs. 3 UAbs. 1 Buchst. b DSGVO i.V.m. bundes- bzw. landesgesetzlicher Steuergesetze durch die Finanzverwaltung und nur für den genannten Zweck.'

/**
 * The letter "Allgemeine Informationen zur Umsetzung der datenschutzrechtlichen Vorgaben der
 * Artikel 12 bis 14 der Datenschutz-Grundverordnung in der Steuerverwaltung" (licence § 5 Nr. 1:
 * show it and let the user confirm it). The official copy of the Federal Central Tax Office, as
 * linked by the tax offices of North Rhine-Westphalia (checked 2026-12-16).
 */
export const ELSTER_PRIVACY_LETTER_URL = 'https://www.bzst.de/SharedDocs/Downloads/DE/Informationen_zum_Datenschutz/allg_informationen_zum_Datenschutz.pdf?__blob=publicationFile&v=5'

/** Names the texts above; a new version asks for a new confirmation. */
export const ELSTER_PRIVACY_VERSION = 'bzst-v5+eric45'

/**
 * A test tax number from the ERiC developer handbook (Bavaria, 198/113/10010 → 9198011310010).
 * Test transmissions use it together with the test marker, so no real tax office sees them.
 */
export const ELSTER_TEST_TAX_NUMBER = '9198011310010'

/** The data type and version ERiC checks a return of the given year with. */
export const ustvaDataType = (year: number) => `UStVA_${year}`

/** The years whose schema server/lib/erp/ustva.ts writes. A new year needs its schema checked first (namespace and fields). */
export const USTVA_YEARS = [2026]

/** What the page "Umsatzsteuer" gets from /api/erp/vat/elster. */
export interface ElsterState {
  settings: {
    taxOffice: string | null
    manufacturerId: string | null
    economicId: string | null
    certificateName: string | null
    certificateUploadedAt: string | null
    privacyConfirmed: boolean
    privacyConfirmedAt: string | null
  }
  missing: string[]
  missingTest: string[]
  /** The tax office's account for paying the tax (from ERiC); null without office or ERiC. */
  bank: { holder: string, iban: string, bic: string | null, bankName: string | null } | null
  transmissions: { id: number, period: string, test: boolean, ok: boolean, ticket: string | null, messages: string[], hasProtocol: boolean, createdAt: string }[]
}
