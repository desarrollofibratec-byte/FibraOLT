// E2E contra el backend en marcha (puerto 3000) + router RouterOS simulado. Requiere E2E_PASS.
import 'dotenv/config'
import { createClient } from '@supabase/supabase-js'
import { startFakeRouterOS } from './fake-routeros-server.ts'

const sb = createClient(process.env.VITE_SUPABASE_URL!, process.env.VITE_SUPABASE_ANON_KEY!)
const { data } = await sb.auth.signInWithPassword({ email: 'desarrollo@fibratec.mx', password: process.env.E2E_PASS! })
const H = { Authorization: `Bearer ${data.session!.access_token}`, 'Content-Type': 'application/json' }
const call = async (m: string, p: string, b?: unknown): Promise<[number, any]> => {
  const r = await fetch('http://localhost:3000/api' + p, { method: m, headers: H, body: b ? JSON.stringify(b) : undefined })
  return [r.status, await r.json().catch(() => ({}))]
}
let fallos = 0
const t = (n: string, ok: boolean, extra = '') => { console.log(ok ? 'OK  ' : 'FAIL', n, extra); if (!ok) fallos++ }

const fake = await startFakeRouterOS(28728, { user: 'admin', password: 'pw' })
const base = { nombre: 'MK-TEST', host: '127.0.0.1', port: 28728, username: 'admin' }

const [s1, j1] = await call('POST', '/mikrotik-devices', { ...base, password: 'mala' })
t('crear con credenciales malas → 422 y no se guarda', s1 === 422, JSON.stringify(j1))
const [, l0] = await call('GET', '/mikrotik-devices')
t('…no quedó registrado', !l0.some((d: any) => d.nombre === 'MK-TEST'))

const [s2, j2] = await call('POST', '/mikrotik-devices', { ...base, password: 'pw' })
t('crear con credenciales buenas → 201', s2 === 201, JSON.stringify(j2).slice(0, 100))
const id = j2.id
t('respuesta SIN password', !JSON.stringify(j2).includes('"password"') && !JSON.stringify(j2).includes('pw"'))
const [, lst] = await call('GET', '/mikrotik-devices')
t('lista SIN password', !JSON.stringify(lst).includes('password'))

const [, ppp] = await call('GET', `/mikrotik-network/${id}/ppp-secrets`)
t('ppp-secrets lista usuarios', ppp[0]?.name === 'cliente1')
t('ppp-secrets NO reenvía password del secret', !JSON.stringify(ppp).includes('SECRETO-PPP') && ppp[0]?.password === undefined)
const [, v6] = await call('GET', `/mikrotik-network/${id}/ipv6-firewall`)
t('ipv6-firewall lee reglas', v6[0]?.action === 'drop')
const [s6] = await call('PATCH', `/mikrotik-network/${id}/ipv6-firewall/*B`, { disabled: true })
t('PATCH regla IPv6', s6 === 200)
const [s6b] = await call('PATCH', `/mikrotik-network/${id}/ipv6-firewall/malo;id`, { disabled: true })
t('ruleId inválido → 400', s6b === 400)

// Bloqueo
const [b1, bj] = await call('POST', `/mikrotik-network/${id}/bloquear`, { ip: '10.9.9.9', comentario: 'Falta de pago' })
t('bloquear → 201', b1 === 201, JSON.stringify(bj).slice(0, 80))
t('IP quedó en la address-list del router', fake.addressList.some((e) => e.address === '10.9.9.9' && e.list === 'bloqueados'))
const [b2] = await call('POST', `/mikrotik-network/${id}/bloquear`, { ip: '10.9.9.9' })
t('bloquear dos veces → 409', b2 === 409)
const [b3] = await call('POST', `/mikrotik-network/${id}/bloquear`, { ip: '999.1.1.1' })
t('IP inválida → 400', b3 === 400)
const [, h1] = await call('GET', `/mikrotik-network/${id}/bloqueos`)
t('historial abierto', h1[0]?.ip === '10.9.9.9' && h1[0]?.desbloqueado_at === null)
await call('POST', `/mikrotik-network/${id}/desbloquear`, { ip: '10.9.9.9' })
t('desbloquear quita la IP del router', !fake.addressList.some((e) => e.address === '10.9.9.9'))
const [, h2] = await call('GET', `/mikrotik-network/${id}/bloqueos`)
t('historial registra desbloqueado_at', !!h2[0]?.desbloqueado_at)

// Usuarios
const [, us] = await call('GET', `/mikrotik-network/${id}/users`)
const admin = us.find((u: any) => u.name === 'admin'), tec = us.find((u: any) => u.name === 'tecnico')
const [e1, ej] = await call('POST', `/mikrotik-network/${id}/users/${encodeURIComponent(admin['.id'])}/estado`, { disabled: true })
t('no deja deshabilitar al usuario de conexión → 409', e1 === 409, ej.error)
const [e2] = await call('POST', `/mikrotik-network/${id}/users/${encodeURIComponent(tec['.id'])}/estado`, { disabled: true })
t('deshabilitar otro usuario → 200', e2 === 200 && fake.users.find((u) => u.name === 'tecnico')!.disabled === 'true')
const [p1, pj] = await call('POST', `/mikrotik-network/${id}/users/${encodeURIComponent(admin['.id'])}/password`, { password: 'nueva123' })
t('cambiar clave del usuario de conexión actualiza la guardada', p1 === 200 && pj.actualizada_en_sistema === true)
const [tt, tj] = await call('POST', `/mikrotik-devices/${id}/test`)
t('…y el sistema sigue conectando con la clave nueva', tj.ok === true, JSON.stringify(tj))
const [p2] = await call('POST', `/mikrotik-network/${id}/users/${encodeURIComponent(tec['.id'])}/password`, { password: 'ab' })
t('contraseña corta → 400', p2 === 400)
void tt

// otro tenant / id inexistente
const [n1] = await call('GET', `/mikrotik-network/00000000-0000-0000-0000-0000000000aa/users`)
t('router inexistente → 404', n1 === 404)

await call('DELETE', `/mikrotik-devices/${id}`)
fake.close()
console.log(fallos ? `\n${fallos} FALLOS` : '\nTodo OK')
process.exit(fallos ? 1 : 0)
