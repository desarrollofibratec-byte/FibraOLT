// Huawei: tarjetas, puertos PON y uplinks (04 §4.3-4.5). Siempre en vivo, solo lectura.
import { Hono } from 'hono'
import { requireAuth, requirePermiso, type AuthVars } from '../middleware/auth.ts'
import { getOlt, conexion } from '../lib/olt.ts'
import { asInt } from '../lib/errors.ts'
import { huaweiLeer, cmd, parseBoards, parsePuertos, parseUplinks } from '../ssh/huawei-client.ts'

export const oltNetwork = new Hono<{ Variables: AuthVars }>()
oltNetwork.use('*', requireAuth)
oltNetwork.use('*', requirePermiso('olt'))

oltNetwork.get('/:oltId/boards', async (c) => {
  const olt = await getOlt(c.get('tenantId'), c.req.param('oltId'), 'huawei')
  const [r] = await huaweiLeer(conexion(olt), [cmd.board(0)])
  return c.json({ filas: parseBoards(r?.salida ?? ''), crudo: r?.salida ?? '' })
})

oltNetwork.get('/:oltId/ports/:slot', async (c) => {
  const olt = await getOlt(c.get('tenantId'), c.req.param('oltId'), 'huawei')
  const slot = asInt(c.req.param('slot'), 'Slot', 0, 64)
  // `display port state all` solo existe dentro de la interfaz de la tarjeta
  const r = await huaweiLeer(conexion(olt), [`interface gpon 0/${slot}`, cmd.portStateAll, 'quit'])
  const crudo = r[1]?.salida ?? ''
  return c.json({ filas: parsePuertos(crudo), crudo })
})

oltNetwork.get('/:oltId/uplinks', async (c) => {
  const olt = await getOlt(c.get('tenantId'), c.req.param('oltId'), 'huawei')
  const r = await huaweiLeer(conexion(olt), cmd.uplinks)
  const crudo = r.map((x) => x.salida).join('\n')
  return c.json({ filas: parseUplinks(crudo), crudo })
})
