// E2E de la verificación en dos pasos contra Supabase real + backend :3000, con un usuario TEMPORAL que se borra al final.
import 'dotenv/config'
import { createHmac, randomBytes } from 'node:crypto'
import { createClient } from '@supabase/supabase-js'

const URL = process.env.VITE_SUPABASE_URL!
const admin = createClient(URL, process.env.SUPABASE_SECRET_KEY!, { auth: { persistSession: false } })
const nuevoCliente = () => createClient(URL, process.env.VITE_SUPABASE_ANON_KEY!, { auth: { persistSession: false, autoRefreshToken: false } })
const API = 'http://localhost:3000/api/red/estado'

function base32(s: string) { const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'; let bits = ''; for (const c of s.replace(/=+$/, '').toUpperCase()) bits += A.indexOf(c).toString(2).padStart(5, '0'); return Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2))) }
function totp(secret: string, offset = 0) {
  const c = Buffer.alloc(8); c.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000) + offset))
  const h = createHmac('sha1', base32(secret)).update(c).digest(); const o = h[19]! & 15
  return String(((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000)).padStart(6, '0')
}
const llamar = async (token: string) => { const r = await fetch(API, { headers: { Authorization: `Bearer ${token}` } }); return { status: r.status, cuerpo: await r.json().catch(() => ({})) as { codigo?: string } } }

let fallos = 0
const t = (n: string, ok: boolean, x = '') => { console.log(ok ? 'OK  ' : 'FAIL', n, x); if (!ok) fallos++ }

const email = `tmp-mfa-${randomBytes(4).toString('hex')}@example.com`, pass = `Tmp-${randomBytes(9).toString('base64url')}`
const { data: creado, error: e0 } = await admin.auth.admin.createUser({ email, password: pass, email_confirm: true })
if (e0 || !creado.user) { console.log('No se pudo crear el usuario temporal:', e0?.message); process.exit(1) }
const uid = creado.user.id
try {
  const a = nuevoCliente()
  const { data: s1, error: e1 } = await a.auth.signInWithPassword({ email, password: pass })
  t('login con contraseña', !e1 && !!s1.session, e1?.message)
  const tok1 = s1.session!.access_token
  t('sin 2FA: el API responde', (await llamar(tok1)).status === 200)

  const { data: en, error: e2 } = await a.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'prueba' })
  t('alta TOTP entrega QR y clave', !e2 && !!en?.totp.qr_code && !!en?.totp.secret, e2?.message)
  t('alta sin verificar NO exige 2FA todavía', (await llamar(tok1)).status === 200)
  const { error: eMala } = await a.auth.mfa.challengeAndVerify({ factorId: en!.id, code: '000000' })
  t('código incorrecto rechazado', !!eMala, eMala?.message)
  const { error: e3 } = await a.auth.mfa.challengeAndVerify({ factorId: en!.id, code: totp(en!.totp.secret) })
  t('código correcto activa el factor', !e3, e3?.message)
  const { data: aal } = await a.auth.mfa.getAuthenticatorAssuranceLevel()
  t('la sesión sube a aal2', aal?.currentLevel === 'aal2')
  const tok2 = (await a.auth.getSession()).data.session!.access_token

  const viejo = await llamar(tok1)
  t('token de contraseña sola (aal1) YA NO entra al API', viejo.status === 401 && viejo.cuerpo.codigo === 'mfa_requerido', JSON.stringify(viejo))
  t('token aal2 sí entra', (await llamar(tok2)).status === 200)

  const b = nuevoCliente()
  const { data: s2 } = await b.auth.signInWithPassword({ email, password: pass })
  t('nuevo login: contraseña sola → API bloqueado', (await llamar(s2.session!.access_token)).status === 401)
  const { data: nivel } = await b.auth.mfa.getAuthenticatorAssuranceLevel()
  t('el cliente detecta que falta el código (next=aal2, current=aal1)', nivel?.nextLevel === 'aal2' && nivel?.currentLevel === 'aal1')
  const f = (await b.auth.mfa.listFactors()).data?.totp[0]
  t('listFactors devuelve el factor verificado', f?.id === en!.id)
  const { error: e4 } = await b.auth.mfa.challengeAndVerify({ factorId: f!.id, code: totp(en!.totp.secret) })
  t('segundo paso con código válido', !e4, e4?.message)
  t('tras el código el API responde', (await llamar((await b.auth.getSession()).data.session!.access_token)).status === 200)

  const { error: e5 } = await b.auth.mfa.unenroll({ factorId: f!.id })
  t('se puede quitar el factor estando en aal2', !e5, e5?.message)
  await b.auth.refreshSession()
  t('sin factor, vuelve a bastar la contraseña', (await llamar((await b.auth.getSession()).data.session!.access_token)).status === 200)
} catch (e) { console.log('ERROR', (e as Error).message); fallos++ } finally {
  await admin.auth.admin.deleteUser(uid)
  const { data: quedan } = await admin.auth.admin.listUsers()
  console.log('usuario temporal eliminado:', !quedan.users.some((u) => u.id === uid))
}
console.log(fallos ? `${fallos} FALLOS` : 'Todo OK'); process.exit(fallos ? 1 : 0)
