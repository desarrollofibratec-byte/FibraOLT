// Estado del sondeo en vivo de una OLT: última sincronización y ONUs detectadas sin registrar (se refresca solo en segundo plano).
import { Hono } from 'hono'
import { requireAuth, requirePermiso, type AuthVars } from '../middleware/auth.ts'
import { getOlt } from '../lib/olt.ts'
import { estadoSync } from '../lib/ont-sync.ts'
import { marcaDeSerial } from '../lib/gpon-vendors.ts'
import { intervaloSyncMs } from '../jobs/ont-live-sync.ts'

export const oltLive = new Hono<{ Variables: AuthVars }>()
oltLive.use('*', requireAuth)
oltLive.use('*', requirePermiso('olt'))

/** Marca de un serial (para mostrarla mientras se escribe en el formulario de registro). */
oltLive.get('/marca/:serial', (c) => c.json(marcaDeSerial(c.req.param('serial'))))

oltLive.get('/:oltId', async (c) => {
  const olt = await getOlt(c.get('tenantId'), c.req.param('oltId'))
  const st = estadoSync(olt.id)
  return c.json({
    brand: olt.brand, intervalo_s: Math.round(intervaloSyncMs(olt.brand) / 1000), ...st,
    detectadas: st.detectadas?.map((d) => ({ ...d, ...marcaDeSerial(d.serial) })) ?? st.detectadas,
  })
})
