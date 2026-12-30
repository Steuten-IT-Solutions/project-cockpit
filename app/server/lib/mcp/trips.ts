import { CAR_RATE_CENTS, tripCents, tripFromInput, tripTotals } from '#shared/lib/trips'
import { TripRepository } from '../erp/trips'
import type { ErpWriter } from './drafts'
import { withEuro } from './shape'
import { objectSchema, type ToolDef, ToolInputError } from './tools'

// Business trips with the private car (page "Fahrten") for Claude, role Super like the page.

type TripTool = ToolDef<ErpWriter>

const listTrips: TripTool = {
  name: 'list_trips',
  title: 'Fahrten auflisten',
  description: `Geschäftliche Fahrten mit dem privaten Auto in einem Jahr, neueste zuerst: metres = gefahrene Strecke in Metern (Hin- und Rückweg), amountCents = Betriebsausgabe (${CAR_RATE_CENTS} Cent je km). Die Summe steht in der EÜR in der Zeile „Fahrten mit dem privaten Auto“.`,
  area: 'super',
  inputSchema: objectSchema({ year: { type: 'integer', minimum: 2000, maximum: 2100, description: 'Jahr, Standard: laufendes Jahr.' } }),
  run: async (args, { services }) => {
    const year = args.int('year', { min: 2000, max: 2100 }) ?? Number(services.today().slice(0, 4))
    const trips = await new TripRepository(services.pool).year(year)
    return withEuro({ year, page: `/erp/trips?year=${year}`, totals: tripTotals(trips), trips })
  },
}

const createTrip: TripTool = {
  name: 'create_trip',
  title: 'Fahrt eintragen',
  description: 'Trägt eine geschäftliche Fahrt mit dem privaten Auto ein. Nur wirklich gefahrene Fahrten für die Firma, nicht für den Arbeitgeber und nicht privat. '
    + 'Kilometer nie schätzen oder raten: Der Benutzer nennt sie, oder sie stehen in einer früheren Fahrt zum selben Ziel (list_trips). Vorher prüfen, dass die Fahrt noch fehlt, und die Angaben zeigen. Ändern und Löschen gehen nur im Cockpit.',
  area: 'super',
  writes: true,
  inputSchema: objectSchema({
    tripOn: { type: 'string', format: 'date', description: 'Tag der Fahrt, JJJJ-MM-TT.' },
    customerId: { type: 'integer', minimum: 1, description: 'Optional: Kunde (id aus list_customers).' },
    destination: { type: 'string', maxLength: 150, description: 'Ziel, z. B. Straße und Ort.' },
    purpose: { type: 'string', maxLength: 200, description: 'Anlass, z. B. "Einrichtung vor Ort".' },
    km: { type: 'number', exclusiveMinimum: 0, maximum: 5000, description: 'Kilometer: der einfache Weg bei roundTrip true, sonst die ganze Strecke. Höchstens zwei Nachkommastellen.' },
    roundTrip: { type: 'boolean', description: 'true = km ist der einfache Weg und wird verdoppelt.' },
  }, ['tripOn', 'destination', 'purpose', 'km', 'roundTrip']),
  run: async (args, { services, user }) => {
    const input = tripFromInput(args.all(), services.today())
    if (typeof input === 'string') throw new ToolInputError(input)
    const repository = new TripRepository(services.pool)
    const problem = await repository.customerProblem(input)
    if (problem !== null) throw new ToolInputError(problem)
    const id = await repository.create(input, user.id, services.now())
    return withEuro({ created: 'trip', id, metres: input.metres, amountCents: tripCents(input.metres), page: `/erp/trips?year=${input.tripOn.slice(0, 4)}` })
  },
}

export const TRIP_TOOLS: TripTool[] = [listTrips, createTrip]
