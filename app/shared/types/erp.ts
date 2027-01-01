import type { Line } from '../lib/erp'
import type { Language } from '../lib/language'
import type { Salutation } from '../lib/personName'
import type { Channel, Delivery, SignatureFacts, SignatureKind } from '../lib/signatures'
import type { AppointmentState } from './calendar'

// What the ERP's API answers (server/api/erp) and the pages show. Amounts in cents,
// quantities in thousandths, dates 'YYYY-MM-DD', timestamps UTC 'YYYY-MM-DD HH:MM:SS'.

export interface CompanySettings {
  name: string
  /** Owner's first and last name (sole proprietorship); printed on every document. */
  ownerName: string | null
  contactName: string | null
  street: string
  postcode: string
  city: string
  country: string
  email: string | null
  phone: string | null
  website: string | null
  taxNumber: string | null
  vatId: string | null
  iban: string
  bic: string | null
  bankName: string | null
  smallBusiness: boolean
  paymentDays: number
  exemptionReason: string | null
  mailFrom: string | null
  mailFromInvoice: string | null
  mailFromCancellation: string | null
  mailFromReminder: string | null
  mailFromQuote: string | null
  mailFromOrder: string | null
  mailText: string | null
  mailTextInvoice: string | null
  mailTextCancellation: string | null
  mailTextQuote: string | null
  mailTextOrder: string | null
  /** The same texts for customers with English documents. */
  mailTextEn: string | null
  mailTextInvoiceEn: string | null
  mailTextCancellationEn: string | null
  mailTextQuoteEn: string | null
  mailTextOrderEn: string | null
  exemptionReasonEn: string | null
  /** Terms (AGB) attached to quotes and orders; null: none. termsDate is the day the text last changed. */
  termsText: string | null
  termsDate: string | null
  hasLogo: boolean
}

export interface Customer {
  id: number
  kind: string
  /** Full name as printed: the company, or first and last name of a private customer. */
  name: string
  /** Private customers only (null for companies). */
  salutation: Salutation | null
  firstName: string | null
  lastName: string | null
  /** Full name of a company's contact person, as printed; built from the three fields below. */
  contactName: string | null
  contactSalutation: Salutation | null
  contactFirstName: string | null
  contactLastName: string | null
  street: string
  postcode: string
  city: string
  country: string
  /** Language of the customer's documents and e-mails. */
  language: Language
  email: string | null
  vatId: string | null
  projectId: number | null
  note: string | null
  /** Own payment term (Zahlungsbedingung); null = the default term. */
  paymentTermId: number | null
  /** Customer category (Kundenkategorie) for category prices; null = none. */
  categoryId: number | null
  archived: boolean
}

/** A customer category (Kundenkategorie), e.g. "Privat" or "Verein"; the price list can have prices per category. */
/** valid: the BZSt confirmed the id; invalid: not issued, not valid then, or wrong format; failed: no answer. */
export type VatIdCheckOutcome = 'valid' | 'invalid' | 'failed'

/** One stored confirmation query of a customer's EU VAT id at the BZSt (server/lib/erp/vatIdCheck.ts). */
export interface VatIdCheck {
  id: number
  customerId: number
  /** The invoice whose finalizing ran the check; null for a check started by hand. */
  invoiceId: number | null
  vatId: string
  requesterVatId: string
  name: string | null
  street: string | null
  postcode: string | null
  city: string | null
  outcome: VatIdCheckOutcome
  /** The BZSt's answer code, e.g. evatr-0000; null when it could not be reached. */
  status: string | null
  message: string
  /** Qualified answer per field: A matches, B differs, C not asked, D not given by the member state. */
  resultName: string | null
  resultStreet: string | null
  resultPostcode: string | null
  resultCity: string | null
  validFrom: string | null
  validUntil: string | null
  /** The BZSt's id of the query and its time (UTC). */
  queryId: string | null
  queriedAt: string | null
  createdAt: string
}

export interface CustomerCategory {
  id: number
  name: string
  archived: boolean
}

export interface CatalogItem {
  id: number
  name: string
  description: string | null
  unit: string
  unitPriceCents: number
  vatRate: number
  /** Billing rhythm in months for recurring invoices (e.g. 12 for "Wartung jährlich"); null = none. */
  intervalMonths: number | null
  /** The default article (Standardartikel): its price is proposed for orders without an agreed rate. */
  isDefault: boolean
  archived: boolean
  /** The article's price list (migration 0042); only where a page needs it. */
  prices?: CatalogPrice[]
}

/** A payment term (Zahlungsbedingung), see shared/lib/paymentTerms.ts. */
export interface PaymentTerm {
  id: number
  name: string
  paymentDays: number
  skontoBp: number | null
  skontoDays: number | null
  isDefault: boolean
  archived: boolean
}

/** A price-list entry of an article: for every customer (both ids null), a customer category or one customer, optionally limited in time. */
export interface CatalogPrice {
  id: number
  catalogItemId: number
  customerId: number | null
  customerName: string | null
  categoryId: number | null
  categoryName: string | null
  unitPriceCents: number
  /** First and last day it applies (YYYY-MM-DD, inclusive); null = open. */
  validFrom: string | null
  validUntil: string | null
  note: string | null
}

/** open: not yet due; overdue: due date passed; partial counts as open or overdue. */
export type InvoiceState = 'draft' | 'open' | 'overdue' | 'paid' | 'cancelled' | 'cancellation' | 'correction' | 'retracted'

export interface InvoiceSummary {
  id: number
  type: '380' | '381'
  status: 'draft' | 'final'
  number: string | null
  customerId: number
  customerName: string
  projectId: number | null
  issueDate: string | null
  deliveryDate: string
  dueDate: string | null
  netCents: number
  taxCents: number
  grossCents: number
  /** Money received. */
  paidCents: number
  /** Skonto the customer deducted with payments: settles the invoice without money. */
  skontoPaidCents: number
  /** The Skonto the invoice offers (basis points, days from the invoice date); null = none. */
  skontoBp: number | null
  skontoDays: number | null
  /** Gross sum of the Rechnungskorrekturen to this invoice. */
  creditedCents: number
  /** A 381 that corrects part of an invoice (Rechnungskorrektur) rather than cancelling it. */
  correction: boolean
  /** A 381 taken back before it was sent: it stays stored but no longer counts. */
  retracted: boolean
  state: InvoiceState
  reminderLevel: number
  sentAt: string | null
  precedingNumber: string | null
  cancelledBy: string | null
  /** The document's language: as issued, or for a draft the customer's current one. */
  language: Language
}

export interface InvoiceEvent { event: string, detail: string | null, createdAt: string }
/** skontoTaxCents: the output VAT the deducted Skonto removes (§ 17 UStG); part of skontoCents. */
export interface Payment { id: number, paidOn: string, amountCents: number, skontoCents: number, skontoTaxCents: number, note: string | null }
export interface Reminder { id: number, level: number, sentOn: string, newDueDate: string, recipient: string }

export interface InvoiceDetail extends InvoiceSummary {
  paymentDays: number
  note: string | null
  lines: Line[]
  events: InvoiceEvent[]
  payments: Payment[]
  reminders: Reminder[]
  customerEmail: string | null
  hash: string | null
  /** The time entries this draft bills (module 6). */
  timeEntryIds: number[]
  /** Draft of a cancellation or correction: the invoice's amount before it; else null. */
  previousGrossCents: number | null
  /** Cancellation and Rechnungskorrekturen to this invoice, or for a 381 the invoice it refers to. */
  related: { id: number, number: string, issueDate: string, grossCents: number, correction: boolean }[]
}

export interface Supplier {
  id: number
  name: string
  vatId: string | null
  taxNumber: string | null
  iban: string | null
  email: string | null
  street: string | null
  postcode: string | null
  city: string | null
  country: string | null
  note: string | null
}

/** An attachment from the mailbox for incoming invoices (server/lib/erp/mailbox.ts). */
export interface IncomingMailFile {
  id: number
  sender: string | null
  subject: string | null
  receivedAt: string | null
  fileName: string
  fileType: string
  status: 'new' | 'booked' | 'ignored'
  incomingInvoiceId: number | null
  problem: string | null
  createdAt: string
}

/**
 * What the Ablage (server/lib/erp/drop.ts) did with a dropped file. done: nothing more to do
 * there; otherwise next says what is left: assign a private bank statement on its page, enter a
 * waiting receipt, or name the account a tax payment came from (then drop it again with paidFrom).
 */
export interface DropResult {
  area: 'incoming' | 'bank' | 'vat'
  done: boolean
  next: 'bank-assign' | 'incoming-enter' | 'vat-account' | null
  /** The page where the result (or the step left) is. */
  link: string | null
  /** The month of a tax payment ("2026-08"), else null. */
  period: string | null
  message: string
  /** For next = incoming-enter: the id of the waiting file (for the MCP tool record_incoming_invoice). */
  waitingFileId?: number
}

/** The mailbox settings as shown; the password is never sent back. */
export interface MailboxSettings {
  host: string | null
  user: string | null
  hasPassword: boolean
}

/** A project's share of an incoming invoice, in basis points (10000 = 100 %). */
export interface ProjectShare { projectId: number, shareBp: number }

export interface IncomingInvoice {
  id: number
  supplierId: number
  supplierName: string
  status: 'open' | 'paid' | 'discarded'
  /** 'credit' for a credit note or refund from the supplier: it lowers the expenses; "paid" means refunded. */
  kind: 'invoice' | 'credit'
  /** For a credit: the incoming invoice it refers to, if known. */
  relatedId: number | null
  number: string
  /** What was bought; null when not said yet. */
  description: string | null
  issueDate: string
  dueDate: string | null
  netCents: number
  taxCents: number
  grossCents: number
  /** The invoice's currency; for another one than EUR the amounts above are in euros, converted at exchangeRate, or 0 while the euros are unknown (euroPending). */
  currency: string
  originalNetCents: number | null
  originalTaxCents: number | null
  /** Units of the currency per 1 euro (as the ECB quotes it). */
  exchangeRate: number | null
  category: string
  /** The project with the largest share; see `projects` for all of them. */
  projectId: number | null
  /** The projects the net amount is split across; empty if none. */
  projects: ProjectShare[]
  iban: string | null
  note: string | null
  format: string
  fileName: string
  fileType: string
  paidOn: string | null
  /** The euros actually debited, when they differ from the gross amount (bank fees, exchange differences). */
  paidCents: number | null
  /** Which account paid: 'private' is a Privateinlage; null when not said. */
  paidFrom: 'business' | 'private' | null
  discardedReason: string | null
  createdAt: string
}

export interface Subscription {
  id: number
  customerId: number
  customerName: string
  projectId: number | null
  name: string
  intervalMonths: number
  nextDate: string
  endDate: string | null
  note: string | null
  active: boolean
  /** The maintenance contract of the company app in projectId (shown in the app, KOMPANIE_WARTUNG). */
  maintenance: boolean
  /** false: not renewed any more; no further drafts, the app shows when maintenance ends. */
  renews: boolean
  /** Maintenance free of charge and without end: no invoices, the app shows "unbefristet". */
  free: boolean
  lines: Line[]
}

export interface SalesDocument {
  id: number
  kind: 'quote' | 'order'
  status: string
  number: string | null
  customerId: number
  customerName: string
  customerEmail: string | null
  projectId: number | null
  issueDate: string | null
  validUntil: string | null
  deliveryDate: string | null
  note: string | null
  quoteId: number | null
  quoteNumber: string | null
  invoiceId: number | null
  invoiceNumber: string | null
  orderId: number | null
  netCents: number
  taxCents: number
  grossCents: number
  /** The document's language: as issued, or for a draft the customer's current one. */
  language: Language
  /** Date of the terms (AGB) stored and sent with the issued document; null: none. */
  termsDate: string | null
  /** Whether the withdrawal notice for consumers was stored and is sent with the issued document. */
  withdrawal: boolean
  lines: Line[]
}

export interface TimeEntry {
  id: number
  workDate: string
  customerId: number
  customerName: string
  projectId: number | null
  orderId: number | null
  orderNumber: string | null
  /** The article the entry is billed as (its name becomes the invoice position), or null. */
  articleId: number | null
  articleName: string | null
  description: string
  /** Discount in hundredths of a percent (1000 = 10 %), 0 = none. */
  discountBp: number
  /** Why the discount is given, or null. */
  discountReason: string | null
  /** "HH:MM" when the hours were entered as start and end, else null. */
  startTime: string | null
  endTime: string | null
  quantityMilli: number
  unit: string
  unitPriceCents: number
  vatRate: number
  invoiceId: number | null
  invoiceNumber: string | null
  invoiceStatus: string | null
}

/** A short choice list for selects: customers, projects, orders. */
export interface Choice { id: number, name: string }

/** A certificate of the Entra app (Microsoft 365, server/lib/graph). */
export interface GraphCertificateInfo {
  id: number
  /** SHA-1 in hex, as the Entra portal shows it. */
  thumbprint: string
  notBefore: string
  notAfter: string
  /** pending: made, not yet accepted by Microsoft; active: in use; retiring: replaced, removed soon. */
  status: 'pending' | 'active' | 'retiring' | 'retired'
  lastUsedAt: string | null
  /** Added by the cockpit itself (true) or uploaded by hand (false). */
  addedByCockpit: boolean
}

/** Microsoft 365 (Graph) as shown on the settings page. */
export interface GraphSettings {
  tenantId: string | null
  clientId: string | null
  appObjectId: string | null
  mailbox: string | null
  fetchEnabled: boolean
  sendEnabled: boolean
  /** Not retired ones, newest first. */
  certificates: GraphCertificateInfo[]
}

/** A booking read from a bank statement (CAMT); amountCents is negative for money out. */
export interface BankTransaction {
  id: number
  /** null for a booking of a private account (the file is not kept). */
  fileId: number | null
  /** business: from a business account; private: from a private account (a Privateinlage). */
  accountKind: 'business' | 'private'
  accountIban: string | null
  bookingDate: string
  valueDate: string | null
  amountCents: number
  currency: string
  counterpartyName: string | null
  counterpartyIban: string | null
  creditorId: string | null
  mandateId: string | null
  bookingText: string | null
  purpose: string | null
  status: 'open' | 'matched' | 'ignored'
  incomingInvoiceId: number | null
  /** The outgoing invoice a credit paid. */
  invoiceId: number | null
  ignoredReason: string | null
}

/** An invoice the page offers for a booking, with why it fits (server/lib/erp/bankMatch.ts). */
export interface BankCandidate { invoiceId: number, score: number, reasons: string[] }

/** An outgoing invoice a credit may have paid; skontoCents: the Skonto the customer deducted. */
export interface BankIncomeCandidate extends BankCandidate { skontoCents: number }

/** An uploaded statement file, kept unchanged. */
export interface BankFile {
  id: number
  fileName: string
  format: string
  accounts: string | null
  fromDate: string | null
  toDate: string | null
  entries: number
  createdAt: string
}

/** A signature on site or a confirmation by link (ERP → Unterschriften): prepared, or signed when signedAt is set. */
export interface SignatureSummary {
  id: number
  /** Only orders without a quote (kind "job"), e.g. "AU-2027-0001"; null for older ones too. */
  number: string | null
  customerId: number
  customerName: string
  documentId: number | null
  documentNumber: string | null
  documentKind: 'quote' | 'order' | null
  kind: SignatureKind
  subject: string | null
  price: string | null
  /** A private customer who orders something: gets the withdrawal notice. */
  withdrawal: boolean
  termsDate: string | null
  createdAt: string
  signedAt: string | null
  signerName: string | null
  place: string | null
  delivery: Delivery | null
  /** The terms in this version were agreed for future orders too. */
  termsFuture: boolean
  /** The consumer asked to start before the withdrawal period ends. */
  earlyStart: boolean
  /** Last time and address the papers were sent before signing, and the signed copy afterwards. */
  papersSentAt: string | null
  papersSentTo: string | null
  copySentAt: string | null
  channel: Channel
  /** The link to confirm: last sent when and where, and until when it works. */
  linkSentAt: string | null
  linkSentTo: string | null
  linkExpiresAt: string | null
  /** The consumer withdrew with the online function, opened from this contract. */
  withdrawnAt: string | null
  /** The appointment the order is for, if sent from "Mein Kalender": its start (UTC) as the customer read it. */
  appointmentStart: string | null
  appointmentAllDay: boolean
  /** How many appointments belong to the order. */
  appointmentCount: number
}

/** A withdrawal sent with the online function (page /widerruf). */
export interface ContractWithdrawal {
  id: number
  /** null: sent without the contract's own link, so it has to be matched by hand. */
  signatureId: number | null
  name: string
  contract: string
  email: string
  receivedAt: string
  /** When the acknowledgement of receipt went out; null: it could not be sent. */
  confirmedAt: string | null
}

/** An appointment of an order, with its time in the calendar now. */
export interface OrderAppointment {
  key: string
  start: string
  allDay: boolean
  /** unknown: Microsoft did not answer, or the appointment is from before the cockpit kept its id. */
  state: 'there' | 'gone' | 'unknown'
  /** The one the order names. */
  named: boolean
}

/** What the pages "Aufträge" and "Unterschriften" need, with the choices for the form (components/AgreementForm.vue). */
export interface SignaturePage {
  signatures: SignatureSummary[]
  withdrawals: ContractWithdrawal[]
  customers: { id: number, name: string, kind: string, email: string | null, categoryId: number | null }[]
  catalog: CatalogItem[]
  /** Version of the current terms; null without terms. */
  termsDate: string | null
}

/** What the page behind the link shows (/bestaetigen); only what the customer may see. */
export interface ConfirmationView {
  kind: SignatureKind
  /** e.g. "Auftrag AU-2027-0001". */
  name: string
  customerName: string
  subject: string | null
  price: string | null
  smallBusiness: boolean
  paymentDays: number
  facts: SignatureFacts
  termsAgreed: boolean
  expiresAt: string
  signedAt: string | null
  signerName: string | null
  earlyStart: boolean
  sentTo: string
  withdrawnAt: string | null
  /** The appointment the order is for, e.g. "05.01.2027 um 10:00 Uhr". */
  appointment: string | null
  /** The appointment may lie within the withdrawal period, so the work needs the early start. */
  appointmentEarly: boolean
  /** Whether the appointment still stands; otherwise the order cannot be confirmed. */
  appointmentState: AppointmentState
}

export interface SignatureDetail extends SignatureSummary {
  customerEmail: string | null
  customerCity: string
  document: SalesDocument | null
  paymentDays: number
  facts: SignatureFacts
  /** Day on which the customer agreed to these terms for future orders before; null: not yet. */
  termsAgreedAt: string | null
}
