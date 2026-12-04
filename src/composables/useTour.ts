import { computed, ref } from 'vue'
import { TOUR } from '@/config/tour'

const CLAVE = 'fibraolt_tour_visto'
const activo = ref(false)
const indice = ref(0)

export function useTour() {
  const paso = computed(() => TOUR[indice.value]!)
  return {
    activo, indice, paso, total: TOUR.length,
    esUltimo: computed(() => indice.value === TOUR.length - 1),
    iniciar() { indice.value = 0; activo.value = true },
    siguiente() { if (indice.value < TOUR.length - 1) indice.value++; else this.terminar() },
    anterior() { if (indice.value > 0) indice.value-- },
    terminar() { activo.value = false; try { localStorage.setItem(CLAVE, '1') } catch { /* modo privado */ } },
    /** ¿Es la primera vez que este navegador entra? */
    primeraVez: () => { try { return !localStorage.getItem(CLAVE) } catch { return false } },
  }
}
