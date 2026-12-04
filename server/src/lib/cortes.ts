// Corte y reconexión de servicio de un contrato.
// Orden seguro: primero se actúa sobre los equipos y SOLO si todo salió bien se cambia el estado en el sistema.
// Cada intento (bueno o malo) queda en el historial del contrato.
import net from 'node:net'
import { supabaseAdmin as db } from './supabase.ts'
import { HttpError } from './errors.ts'
import { getOlt, conexion } from './olt.ts'
import { getMikrotik } from './mikrotik.ts'
import { huaweiConfigurar, cmd } from '../ssh/huawei-client.ts'
import { conMikrotik, leer } from '../mikrotik/client.ts'

export const LISTA_CORTE = 'bloqueados'
export type Metodo = 'olt' | 'mikrotik'
export const MOTIVOS = ['Mora de pago', 'A solicitud del cliente', 'Mantenimiento', 'Otro'] as const

export interface ContratoCorte {
  id: string; numero: string; estado: string; cliente_id: string
  olt_device_id: string | null; olt_frame: number | null; olt_slot: number | null; olt_port: number | null; olt_ont_id: number | null
  ip_servicio: string | null; mikrotik_device_id: string | null
}

export const tieneOnt = (k: ContratoCorte) => !!k.olt_device_id && k.olt_frame != null && k.olt_slot != null && k.olt_port != null && k.olt_ont_id != null
export const tieneRouter = (k: ContratoCorte) => !!k.ip_servicio && !!k.mikrotik_device_id
export const metodosDisponibles = (k: ContratoCorte): Metodo[] => [...(tieneOnt(k) ? ['olt' as const] : []), ...(tieneRouter(k) ? ['mikrotik' as const] : [])]

export function ipValida(v: unknown): string {
  const s = typeof v === 'string' ? v.trim() : ''
  if (!net.isIPv4(s)) throw new HttpError(400, 'IP de servicio inválida (solo IPv4, ej. 10.10.5.23)')
  return s
}

export async function registrarEvento(t: string, k: Pick<ContratoCorte, 'id' | 'cliente_id'>, tipo: string, datos: { detalle?: string; motivo?: string | null; metodo?: string | null; usuario?: string | null }) {
  await db.from('contrato_eventos').insert({ tenant_id: t, contrato_id: k.id, cliente_id: k.cliente_id, tipo, detalle: datos.detalle ?? null, motivo: datos.motivo ?? null, metodo: datos.metodo ?? null, usuario_id: datos.usuario ?? null })
}

// ---- Acciones sobre equipos ----
async function ontOlt(t: string, k: ContratoCorte, activar: boolean) {
  const olt = await getOlt(t, k.olt_device_id as string, 'huawei')
  await huaweiConfigurar(conexion(olt), [`interface gpon ${k.olt_frame}/${k.olt_slot}`, activar ? cmd.activarOnt(k.olt_port as number, k.olt_ont_id as number) : cmd.desactivarOnt(k.olt_port as number, k.olt_ont_id as number), 'quit'])
}

async function routerBloquear(t: string, k: ContratoCorte, userId: string | null, motivo: string) {
  const mk = await getMikrotik(t, k.mikrotik_device_id as string)
  const ip = k.ip_servicio as string
  const comentario = `Corte ${k.numero}${motivo ? ` - ${motivo}` : ''}`.replace(/[\r\n]/g, ' ').slice(0, 200)
  const nuevoId = await conMikrotik(mk, async (api) => {
    const ya = await leer(api, '/ip/firewall/address-list/print', `?list=${LISTA_CORTE}`, `?address=${ip}`)
    if (ya.length) return null
    const r = (await api.write(['/ip/firewall/address-list/add', `=list=${LISTA_CORTE}`, `=address=${ip}`, `=comment=${comentario}`])) as unknown as { ret?: string }[]
    return r[0]?.ret ?? null
  })
  const { data: abierto } = await db.from('bloqueos').select('id').eq('tenant_id', t).eq('mikrotik_device_id', mk.id).eq('ip', ip).is('desbloqueado_at', null).maybeSingle()
  if (!abierto) {
    const { error } = await db.from('bloqueos').insert({ tenant_id: t, mikrotik_device_id: mk.id, ip, comentario, cliente_id: k.cliente_id, bloqueado_por: userId })
    if (error) {
      if (nuevoId) await conMikrotik(mk, (api) => leer(api, '/ip/firewall/address-list/remove', `=.id=${nuevoId}`)).catch(() => undefined)
      throw new HttpError(500, error.message)
    }
  }
}

async function routerDesbloquear(t: string, k: ContratoCorte) {
  const mk = await getMikrotik(t, k.mikrotik_device_id as string)
  const ip = k.ip_servicio as string
  await conMikrotik(mk, async (api) => {
    const filas = await leer(api, '/ip/firewall/address-list/print', `?list=${LISTA_CORTE}`, `?address=${ip}`)
    for (const f of filas) if (f['.id'] && /^\*[0-9A-Fa-f]+$/.test(String(f['.id']))) await leer(api, '/ip/firewall/address-list/remove', `=.id=${f['.id']}`)
  })
  await db.from('bloqueos').update({ desbloqueado_at: new Date().toISOString() }).eq('tenant_id', t).eq('mikrotik_device_id', mk.id).eq('ip', ip).is('desbloqueado_at', null)
}

export interface Resultado { contrato_id: string; numero: string; ok: boolean; mensaje: string }

/** Corta o reconecta UN contrato. Lanza HttpError solo para errores de petición; los fallos de red se devuelven como resultado. */
export async function aplicar(t: string, userId: string | null, contratoId: string, accion: 'cortar' | 'reconectar', opciones: { motivo?: string | null; metodos?: Metodo[] }): Promise<Resultado> {
  const { data: k } = await db.from('contratos')
    .select('id, numero, estado, cliente_id, olt_device_id, olt_frame, olt_slot, olt_port, olt_ont_id, ip_servicio, mikrotik_device_id, corte_metodo')
    .eq('tenant_id', t).eq('id', contratoId).maybeSingle()
  if (!k) throw new HttpError(404, 'Contrato no encontrado')
  const ctr = k as ContratoCorte & { corte_metodo: string | null }
  const base = { contrato_id: ctr.id, numero: ctr.numero }
  const cortando = accion === 'cortar'
  const motivo = (opciones.motivo ?? '').trim().slice(0, 200) || null

  if (ctr.estado === 'finalizado') return { ...base, ok: false, mensaje: 'El contrato está finalizado' }
  if (cortando && ctr.estado === 'suspendido') return { ...base, ok: false, mensaje: 'Ya está cortado' }
  if (!cortando && ctr.estado !== 'suspendido') return { ...base, ok: false, mensaje: 'No está cortado' }

  const disp = metodosDisponibles(ctr)
  // Al reconectar se deshace exactamente lo que se hizo al cortar
  const previos = !cortando && ctr.corte_metodo ? (ctr.corte_metodo.split(',') as Metodo[]).filter((m) => disp.includes(m)) : []
  const pedidos = cortando ? (opciones.metodos?.length ? opciones.metodos : disp) : (previos.length ? previos : disp)
  const metodos = pedidos.filter((m) => disp.includes(m))
  if (!metodos.length) {
    const msg = 'Sin ONU vinculada ni IP de servicio: no hay nada que cortar en la red. Vincula la ONU primero.'
    await registrarEvento(t, ctr, cortando ? 'corte_fallido' : 'reconexion_fallida', { detalle: msg, motivo, usuario: userId })
    return { ...base, ok: false, mensaje: msg }
  }

  const hechos: Metodo[] = []
  try {
    // Cortar: primero el router (reversible y rápido), luego la ONU. Reconectar: al revés.
    const orden: Metodo[] = cortando ? ['mikrotik', 'olt'] : ['olt', 'mikrotik']
    for (const m of orden.filter((x) => metodos.includes(x))) {
      if (m === 'olt') await ontOlt(t, ctr, !cortando)
      else if (cortando) await routerBloquear(t, ctr, userId, motivo ?? '')
      else await routerDesbloquear(t, ctr)
      hechos.push(m)
    }
  } catch (e) {
    // Deshace lo ya hecho para no dejar al cliente a medias
    for (const m of hechos) {
      try { if (m === 'olt') await ontOlt(t, ctr, cortando); else if (cortando) await routerDesbloquear(t, ctr); else await routerBloquear(t, ctr, userId, 'reintento') } catch { /* mejor esfuerzo */ }
    }
    const msg = `${(e as Error).message}${hechos.length ? ' (se deshizo lo aplicado)' : ''}`
    await registrarEvento(t, ctr, cortando ? 'corte_fallido' : 'reconexion_fallida', { detalle: msg, motivo, metodo: metodos.join(','), usuario: userId })
    return { ...base, ok: false, mensaje: msg }
  }

  const ahora = new Date().toISOString()
  await db.from('contratos').update(cortando
    ? { estado: 'suspendido', corte_at: ahora, corte_motivo: motivo, corte_metodo: metodos.join(',') }
    : { estado: 'activo', corte_at: null, corte_motivo: null, corte_metodo: null }).eq('tenant_id', t).eq('id', ctr.id)
  await sincronizarCliente(t, ctr.cliente_id)
  const donde = metodos.map((m) => (m === 'olt' ? 'ONU en la OLT' : 'IP en MikroTik')).join(' + ')
  await registrarEvento(t, ctr, cortando ? 'corte' : 'reconexion', { detalle: donde, motivo, metodo: metodos.join(','), usuario: userId })
  return { ...base, ok: true, mensaje: cortando ? `Servicio cortado (${donde})` : `Servicio reconectado (${donde})` }
}

/** El cliente queda «cortado» solo si TODOS sus contratos vigentes están cortados; si no, «activo». */
export async function sincronizarCliente(t: string, clienteId: string) {
  const { data: cli } = await db.from('clientes').select('estado').eq('tenant_id', t).eq('id', clienteId).maybeSingle()
  if (!cli || cli.estado === 'retirado') return
  const { data: ks } = await db.from('contratos').select('estado').eq('tenant_id', t).eq('cliente_id', clienteId).neq('estado', 'finalizado')
  if (!ks?.length) return
  const todosCortados = ks.every((x) => x.estado === 'suspendido')
  const nuevo = todosCortados ? 'cortado' : 'activo'
  if (cli.estado !== nuevo && (cli.estado === 'activo' || cli.estado === 'cortado' || cli.estado === 'suspendido')) {
    await db.from('clientes').update({ estado: nuevo }).eq('tenant_id', t).eq('id', clienteId)
  }
}
