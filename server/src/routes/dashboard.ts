import { Hono } from 'hono'
import { supabaseAdmin as db } from '../lib/supabase.ts'
import { requireAuth, type AuthVars } from '../middleware/auth.ts'

export const dashboard = new Hono<{ Variables: AuthVars }>()

const RX_MIN = -27
const RX_MAX = -8

// Conteo sin traer filas: count:'exact' + head:true
const count = (table: string, tenantId: string) =>
  db.from(table).select('*', { count: 'exact', head: true }).eq('tenant_id', tenantId)

dashboard.get('/', requireAuth, async (c) => {
  const t = c.get('tenantId')

  // Doce consultas en paralelo, nunca en serie.
  const [
    cliActivos, cliSuspendidos, cliCortados,
    ctrActivos, ctrPorInstalar,
    oltOk, oltSinProbar, oltProblemas,
    cliRecientes,
    ontOnline, ontOffline, ontSenalBaja,
  ] = await Promise.all([
    count('clientes', t).eq('estado', 'activo'),
    count('clientes', t).eq('estado', 'suspendido'),
    count('clientes', t).eq('estado', 'cortado'),
    count('contratos', t).eq('estado', 'activo'),
    count('contratos', t).eq('estado', 'activo').is('olt_ont_id', null),
    count('olt_devices', t).eq('last_test_ok', true),
    count('olt_devices', t).is('last_test_ok', null),
    db.from('olt_devices').select('id, nombre, host').eq('tenant_id', t).eq('last_test_ok', false),
    db.from('clientes').select('id, nombre_completo, estado, created_at').eq('tenant_id', t)
      .order('created_at', { ascending: false }).limit(5),
    count('olt_ont_inventory', t).eq('run_state', 'online'),
    count('olt_ont_inventory', t).eq('run_state', 'offline'),
    count('olt_ont_inventory', t).or(`rx_power_dbm.lt.${RX_MIN},rx_power_dbm.gt.${RX_MAX}`),
  ])

  const firstError = [
    cliActivos, cliSuspendidos, cliCortados, ctrActivos, ctrPorInstalar,
    oltOk, oltSinProbar, oltProblemas, cliRecientes, ontOnline, ontOffline, ontSenalBaja,
  ].find((r) => r.error)?.error
  if (firstError) return c.json({ error: firstError.message }, 500)

  const olts = oltProblemas.data ?? []

  return c.json({
    generado_en: new Date().toISOString(),
    clientes: {
      activos: cliActivos.count ?? 0,
      suspendidos: cliSuspendidos.count ?? 0,
      cortados: cliCortados.count ?? 0,
      recientes: cliRecientes.data ?? [],
    },
    contratos: { activos: ctrActivos.count ?? 0, por_instalar: ctrPorInstalar.count ?? 0 },
    red: {
      olts: {
        ok: oltOk.count ?? 0,
        caidas: olts.length,
        sin_probar: oltSinProbar.count ?? 0,
        con_problemas: olts,
      },
      onts: {
        online: ontOnline.count ?? 0,
        offline: ontOffline.count ?? 0,
        senal_baja: ontSenalBaja.count ?? 0,
      },
      // Codificado a mano: esos módulos llegan en fases posteriores (ver 17.3)
      mikrotiks: { disponible: false },
    },
    soporte: { disponible: false },
    facturacion: { disponible: false },
  })
})
