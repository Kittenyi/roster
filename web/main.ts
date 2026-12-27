import {createApp} from 'vue'
import Mobile from './Mobile.vue'
createApp(Mobile).mount('#app')
if('serviceWorker' in navigator)void navigator.serviceWorker.register('/roster/sw.js')
