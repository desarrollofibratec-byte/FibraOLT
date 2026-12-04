import { computed, ref } from 'vue'
import { CLAVE_TEMA, TEMAS, TEMA_POR_DEFECTO } from '@/config/temas'
import { supabase } from '@/lib/supabase'

const valido = (id: unknown): id is string => typeof id === 'string' && TEMAS.some((t) => t.id === id)
const guardado = (() => { try { return localStorage.getItem(CLAVE_TEMA) } catch { return null } })()
const actual = ref<string>(valido(guardado) ? guardado : TEMA_POR_DEFECTO)

function pintar(id: string) {
  document.documentElement.setAttribute('data-theme', id)
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', TEMAS.find((t) => t.id === id)?.navegador ?? '#15171c')
}

export function useTema() {
  return {
    actual,
    temas: TEMAS,
    info: computed(() => TEMAS.find((t) => t.id === actual.value)!),
    /** Cambia el tema, lo recuerda en este navegador y en la cuenta (para verlo igual desde otra computadora). */
    elegir(id: string) {
      if (!valido(id)) return
      actual.value = id; pintar(id)
      try { localStorage.setItem(CLAVE_TEMA, id) } catch { /* modo privado */ }
      void supabase.auth.getSession().then(({ data }) => { if (data.session) void supabase.auth.updateUser({ data: { tema: id } }) })
    },
    /** Al iniciar sesión: si la cuenta tiene un tema guardado, se usa ese. */
    desdePerfil(meta: Record<string, unknown> | undefined) {
      const t = meta?.tema
      if (valido(t) && t !== actual.value) { actual.value = t; pintar(t); try { localStorage.setItem(CLAVE_TEMA, t) } catch { /* noop */ } }
    },
    iniciar() { pintar(actual.value) },
  }
}
