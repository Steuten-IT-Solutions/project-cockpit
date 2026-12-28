import { APP_OFFERS, APP_ORDER_LIMITS, APP_ORDER_STATUS, APP_PLATFORMS, type AppOrderStatus, appOrderFromFields, maintenanceText } from '#shared/lib/appOrders'
import { AppOrderRepository } from '../erp/appOrders'
import type { ErpWriter } from './drafts'
import { page, PAGING, withEuro } from './shape'
import { objectSchema, type ToolDef, ToolInputError } from './tools'

// The orders of the club app (page "Bestellungen") for Claude: read them, and note one that
// came in another way, e.g. by phone. Accepting is a decision about a contract and rejecting
// ends an order, so both stay in the browser.

type OrderTool = ToolDef<ErpWriter>

const listAppOrders: OrderTool = {
  name: 'list_app_orders',
  title: 'Bestellungen der Vereins-App',
  description: 'Bestellungen der Vereins-App (Kompanie-App) und der Vereins-Webseite von unserer Webseite: Angebot (offer: app, website oder both = Kombipaket), Verein, Ansprechpartner, Anschrift, Preise, Wartung (freiwillig, null = keine nach dem ersten Jahr), Farben, ob ein Logo da ist (logoType) und Status '
    + '(open = wartet auf Annahme). Bei angenommenen stehen Kunde, Rechnung und Wartungsabo als id dabei. Annehmen und Ablehnen gehen nur im Cockpit.',
  area: 'sales',
  inputSchema: objectSchema({
    status: { type: 'string', enum: Object.keys(APP_ORDER_STATUS), description: 'Nur Bestellungen mit diesem Status.' },
    ...PAGING,
  }),
  run: async (args, { services }) => {
    const status = args.all().status as AppOrderStatus | undefined
    const list = (await new AppOrderRepository(services.pool).list()).filter(o => status === undefined || o.status === status)
    const { items, ...paging } = page(list, args)
    return withEuro({
      ...paging,
      orders: items.map(o => ({ ...o, statusLabel: APP_ORDER_STATUS[o.status], offerLabel: APP_OFFERS[o.offer], platformLabel: APP_PLATFORMS[o.platform], maintenanceLabel: maintenanceText(o) })),
      page: '/erp/app-orders',
    })
  },
}

const text = (key: keyof typeof APP_ORDER_LIMITS, description: string) => ({ type: 'string', maxLength: APP_ORDER_LIMITS[key], description })

const createAppOrder: OrderTool = {
  name: 'create_app_order',
  title: 'Bestellung der Vereins-App notieren',
  description: 'Notiert eine Bestellung der Vereins-App, der Vereins-Webseite oder des Kombipakets, die nicht über die Webseite kam (z. B. am Telefon). Sie erscheint offen auf der Seite „Bestellungen“; '
    + 'erst das Annehmen im Cockpit legt Kunde, Rechnungsentwurf und Wartungsabo an. Es geht keine E-Mail raus. Preise sind die der Webseite. Vorher dem Benutzer die Angaben zeigen.',
  area: 'sales',
  writes: true,
  inputSchema: objectSchema({
    club: text('club', 'Name des Vereins.'),
    firstName: text('firstName', 'Vorname der bestellenden Person.'),
    lastName: text('lastName', 'Nachname der bestellenden Person.'),
    position: text('position', 'Funktion im Verein, z. B. "Kassierer".'),
    email: text('email', 'E-Mail-Adresse.'),
    phone: text('phone', 'Optional: Telefon.'),
    street: text('street', 'Straße und Hausnummer.'),
    postcode: text('postcode', 'PLZ, fünf Ziffern (nur Deutschland).'),
    city: text('city', 'Ort.'),
    offer: { type: 'string', enum: Object.keys(APP_OFFERS), description: 'Was bestellt wird: app (nur die App, Standard), website (nur die Webseite) oder both (Kombipaket).' },
    platform: { type: 'string', enum: Object.keys(APP_PLATFORMS), description: 'Wo App oder Webseite laufen sollen (die Webseite geht nicht innerhalb von WordPress): wordpress, webspace oder unsure (noch offen).' },
    maintenanceMonths: { type: 'integer', enum: [12, 1, 0], description: 'Wartung ab dem zweiten Jahr: 12 = jährlich, 1 = monatlich, 0 = keine (sie ist freiwillig).' },
    mainColor: { type: 'string', maxLength: 7, description: 'Optional: Hauptfarbe als #rrggbb.' },
    accentColor: { type: 'string', maxLength: 7, description: 'Optional: zweite Farbe als #rrggbb.' },
    language: { type: 'string', enum: ['de', 'en'], description: 'Sprache der Belege, Standard: de.' },
    note: text('note', 'Optional: Notiz.'),
  }, ['club', 'firstName', 'lastName', 'position', 'email', 'street', 'postcode', 'city', 'platform', 'maintenanceMonths']),
  run: async (args, { services }) => {
    const order = appOrderFromFields(args.all(), null)
    if (typeof order === 'string') throw new ToolInputError(order)
    const id = await new AppOrderRepository(services.pool).create(order, null, services.now())
    return withEuro({ created: 'app_order', id, club: order.club, setupCents: order.setupCents, maintenanceCents: order.maintenanceCents, page: '/erp/app-orders', message: 'Bestellung notiert. Annehmen geht im Cockpit.' })
  },
}

export const APP_ORDER_TOOLS: OrderTool[] = [listAppOrders, createAppOrder]
