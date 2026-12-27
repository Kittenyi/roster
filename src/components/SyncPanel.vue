<script setup lang="ts">
import { ref } from 'vue'
import { Smartphone, Sparkles } from 'lucide-vue-next'
import { key, status, busy, sync, disconnect } from '@/services/sync'
import { invite } from '@/core/cloud'
import { invoke } from '@tauri-apps/api/tauri'
import QRCode from 'qrcode'

const recovery=ref(''), qr=ref(''), info=ref(''), reveal=ref(false), erasePrompt=ref(false)
const client=ref('Codex'), agent=ref('')
async function generate(){
  qr.value=''
  info.value='正在生成…'
  try {
    const link=await invite(key.value)
    qr.value=await QRCode.toDataURL(link,{width:210,margin:3})
    info.value='仅供本人扫码 · 5 分钟内有效 · 使用一次后失效'
    setTimeout(()=>{if(qr.value && current===qr.value){qr.value=''; info.value='请重新生成二维码'}},300000)
    const current=qr.value
  } catch(e){info.value=String(e)}
}
async function install(){
  try{agent.value=await invoke<string>('install_roster',{client:client.value})}
  catch(e){agent.value=String(e)}
}
async function leave(remove:boolean){
  await disconnect(remove)
  qr.value=info.value=recovery.value=''
  reveal.value=erasePrompt.value=false
}
</script>
<template>
<section class="settings-card">
  <div class="settings-card__heading"><Smartphone :size="17"/><div><h2>设备与同步</h2><p>{{status}}</p></div></div>
  <template v-if="!key">
    <p class="hint">开启后，全部任务（含备注、归档和回收站）将在本机加密后同步到 roversea.one。请单独保存恢复密钥。</p>
    <div class="actions"><button class="ghost-button" :disabled="busy" @click="sync(true)">开启加密同步</button></div>
    <details><summary>已有设备？用恢复密钥合并任务</summary>
    <input type="password" v-model.trim="recovery" placeholder="64 位恢复密钥"/>
    <button class="ghost-button" :disabled="busy || !recovery" @click="sync(false,recovery)">连接并合并</button></details>
  </template>
  <template v-else>
    <div class="actions">
      <button class="ghost-button" @click="generate">添加手机</button>
      <button class="ghost-button" :disabled="busy" @click="sync()">立即同步</button>
      <button class="ghost-button" @click="reveal=!reveal">{{reveal?'隐藏':'查看'}}恢复密钥</button>
    </div>
    <p v-if="reveal" class="hint">持有者可读取、修改和删除云端任务。请保存到密码管理器，切勿分享。<textarea readonly :value="key" @focus="($event.target as HTMLTextAreaElement).select()"/></p>
    <img v-if="qr" :src="qr" alt="一次性配对二维码"/>
    <p class="hint">{{info}}</p>
    <details><summary>断开或清除云端数据</summary>
      <p class="hint">断开只移除本机密钥。删除云端副本会停止所有设备同步，各设备仍保留本地数据。</p>
      <button class="ghost-button" :disabled="busy" @click="leave(false)">断开本机</button>
      <button class="ghost-button danger-button" :disabled="busy" @click="erasePrompt?leave(true):erasePrompt=true">{{erasePrompt?'确认永久删除云端副本':'删除云端副本'}}</button>
    </details>
  </template>
</section>
<section class="settings-card">
  <div class="settings-card__heading"><Sparkles :size="17"/><div><h2>连接 AI 助手</h2><p>对助手说「记到册，核对报价，下午三点开会」。</p></div></div>
  <div class="actions"><select v-model="client" @change="agent=''"><option v-for="name in ['Codex','Claude Code','Gemini CLI','Cursor','MCP']" :key="name">{{name}}</option></select>
    <button class="ghost-button" @click="install">{{client==='MCP'?'生成 MCP 配置':'安装本机技能'}}</button></div>
  <p class="hint">授权助手向本机册添加任务。未打开册时先排队。{{client==='MCP'?'将配置合并到客户端的 MCP 设置中。':''}}</p>
  <textarea v-if="agent && client==='MCP'" readonly :value="agent" @focus="($event.target as HTMLTextAreaElement).select()"/>
  <p v-else class="hint">{{agent}}</p>
</section>
</template>
<style scoped>
.actions{display:flex;flex-wrap:wrap;gap:8px;margin:10px 0}
.hint,details{font-size:12px;line-height:1.7;color:var(--muted)}
summary{cursor:pointer}
input,select,textarea{color:var(--ink);background:var(--paper);border:1px solid var(--line);border-radius:7px;padding:6px;font-size:12px;user-select:text}
textarea{display:block;width:100%;height:64px;margin:6px 0;resize:none}
</style>
