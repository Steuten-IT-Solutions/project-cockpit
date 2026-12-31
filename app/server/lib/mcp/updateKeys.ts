import { keyState, OFFERS } from '#shared/lib/updateKeys'
import { UpdateKeyRepository } from '../updates/keys'
import type { ErpWriter } from './drafts'
import { withEuro } from './shape'
import { objectSchema, type ToolDef } from './tools'

// The update keys of the company apps (page "Update-Schlüssel") for Claude, read only and without the
// keys themselves: whoever has a key gets packages, so it is only shown in the browser.

const listUpdateKeys: ToolDef<ErpWriter> = {
  name: 'list_update_keys',
  title: 'Update-Schlüssel auflisten',
  description: 'Update-Schlüssel der Kompanie-Apps: Kompanie, Wartungsvertrag, Angebot und die Installationen, die den Schlüssel nutzen (erlaubt sind eine echte und eine Testinstallation). '
    + 'state: active = bekommt alle Versionen, ended = nur Versionen bis zum letzten Wartungstag, no_contract = kein Wartungsvertrag gewählt, keine Versionen, blocked = gesperrt. '
    + 'Der Schlüssel selbst steht nur im Cockpit; anlegen, sperren und ersetzen gehen nur dort.',
  area: 'super',
  inputSchema: objectSchema(),
  run: async (_args, { services }) => {
    const keys = await new UpdateKeyRepository(services.pool).list()
    return withEuro({ keys: keys.map(k => ({ ...k, state: keyState(k, services.today()), offerLabel: k.offer === null ? null : OFFERS[k.offer] })), page: '/erp/update-keys' })
  },
}

export const UPDATE_KEY_TOOLS: ToolDef<ErpWriter>[] = [listUpdateKeys]
