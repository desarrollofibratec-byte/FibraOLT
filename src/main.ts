import { createApp } from 'vue'
import { createPinia } from 'pinia'
import App from './App.vue'
import { router } from './router'
import { useTema } from './composables/useTema'
import './style.css'

useTema().iniciar()
createApp(App).use(createPinia()).use(router).mount('#app')
