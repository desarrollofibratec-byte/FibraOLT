import { defineStore } from 'pinia'
import { ref, computed } from 'vue'
import type { Session } from '@supabase/supabase-js'
import { supabase } from '@/lib/supabase'

export interface FactorTotp { id: string; friendly_name?: string; status: string; created_at: string }

export const useAuthStore = defineStore('auth', () => {
  const session = ref<Session | null>(null)
  const ready = ref(false)
  /** Nivel de seguridad de la sesión: aal1 = solo contraseña, aal2 = contraseña + código de la app */
  const nivel = ref<{ actual: string | null; siguiente: string | null }>({ actual: null, siguiente: null })
  const email = computed(() => session.value?.user.email ?? '')
  const isLoggedIn = computed(() => !!session.value)
  /** Hay sesión de contraseña pero falta el código de la app → no se deja entrar al sistema */
  const requiereMfa = computed(() => !!session.value && nivel.value.siguiente === 'aal2' && nivel.value.actual !== 'aal2')

  async function refrescarNivel() {
    const { data } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel()
    nivel.value = { actual: data?.currentLevel ?? null, siguiente: data?.nextLevel ?? null }
  }

  async function init() {
    const { data } = await supabase.auth.getSession()
    session.value = data.session
    if (data.session) await refrescarNivel()
    // Nunca se llama a supabase de forma síncrona dentro de este callback (puede bloquear el cliente): se difiere
    supabase.auth.onAuthStateChange((_e, s) => {
      session.value = s
      setTimeout(() => { if (s) void refrescarNivel(); else nivel.value = { actual: null, siguiente: null } }, 0)
    })
    ready.value = true
  }

  /** Devuelve true si además hay que pedir el código de la app de autenticación. */
  async function login(emailInput: string, password: string): Promise<boolean> {
    const { error } = await supabase.auth.signInWithPassword({ email: emailInput, password })
    if (error) throw new Error(error.message)
    await refrescarNivel()
    return requiereMfa.value
  }

  async function logout() {
    await supabase.auth.signOut()
  }

  // ---------- Recuperación de contraseña ----------
  async function pedirRecuperacion(emailInput: string) {
    const { error } = await supabase.auth.resetPasswordForEmail(emailInput.trim(), { redirectTo: `${window.location.origin}/restablecer` })
    if (error) throw new Error(error.message)
  }
  async function cambiarPassword(nueva: string) {
    const { error } = await supabase.auth.updateUser({ password: nueva })
    if (error) throw new Error(error.message)
  }

  // ---------- Verificación en dos pasos (TOTP) ----------
  async function factores(): Promise<FactorTotp[]> {
    const { data, error } = await supabase.auth.mfa.listFactors()
    if (error) throw new Error(error.message)
    return (data?.totp ?? []) as FactorTotp[] // `totp` solo trae los verificados
  }
  /** Paso 2 del inicio de sesión: valida el código de 6 dígitos con el primer factor verificado. */
  async function verificarCodigo(codigo: string) {
    const f = (await factores())[0]
    if (!f) throw new Error('No hay un autenticador configurado para esta cuenta')
    const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId: f.id, code: codigo.replace(/\s/g, '') })
    if (error) throw new Error(error.message === 'Invalid TOTP code entered' ? 'Código incorrecto o vencido' : error.message)
    await refrescarNivel()
  }
  async function iniciarAlta(nombre: string) {
    // Si quedó una alta a medias (sin verificar) se limpia: Supabase no permite dos con el mismo nombre
    const { data: todos } = await supabase.auth.mfa.listFactors()
    for (const f of todos?.all ?? []) if (f.status === 'unverified') await supabase.auth.mfa.unenroll({ factorId: f.id })
    const { data, error } = await supabase.auth.mfa.enroll({ factorType: 'totp', friendlyName: nombre })
    if (error) throw new Error(error.message)
    return { id: data.id, qr: data.totp.qr_code, secreto: data.totp.secret }
  }
  async function confirmarAlta(factorId: string, codigo: string) {
    const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId, code: codigo.replace(/\s/g, '') })
    if (error) throw new Error(error.message === 'Invalid TOTP code entered' ? 'Código incorrecto o vencido' : error.message)
    await refrescarNivel()
  }
  async function cancelarAlta(factorId: string) { await supabase.auth.mfa.unenroll({ factorId }) }
  async function quitarFactor(factorId: string) {
    const { error } = await supabase.auth.mfa.unenroll({ factorId })
    if (error) throw new Error(error.message)
    await supabase.auth.refreshSession()
    await refrescarNivel()
  }

  return {
    session, ready, email, isLoggedIn, nivel, requiereMfa, init, login, logout,
    pedirRecuperacion, cambiarPassword, factores, verificarCodigo, iniciarAlta, confirmarAlta, cancelarAlta, quitarFactor,
  }
})
