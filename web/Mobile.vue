<script setup lang="ts">
import {ref,computed} from 'vue'
import {claim,exchange} from '@/core/cloud'
import {emptyVault,readVault,rollDailyTasks} from '@/core/vault'
import {dayKey} from '@/core/clock'
import {readDraft} from '@/core/parse'
import {reduce,type Command} from '@/core/reduce'
import {todayTasks,openTasks,inboxTasks} from '@/core/select'
const saved=localStorage.getItem('roster.mobile')
const vault=ref(saved?readVault(JSON.parse(saved)):emptyVault())
const key=ref(localStorage.getItem('roster.key')||'')
const status=ref(''), input=ref(''), recovery=ref(''), tab=ref(0), pending=ref(false)
const day=ref(dayKey())
const rows=computed(()=>[todayTasks(vault.value,day.value),openTasks(vault.value),inboxTasks(vault.value)][tab.value])
function save(){
  localStorage.setItem('roster.mobile',JSON.stringify(vault.value))
}
async function connect(candidate=key.value){
  if(pending.value||!candidate)return
  pending.value=true
  try{
    vault.value=rollDailyTasks(vault.value)
    save()
    await exchange(candidate,{read:()=>vault.value.tasks,apply:async tasks=>{vault.value.tasks=tasks;save()}})
    localStorage.setItem('roster.key',candidate)
    key.value=candidate
    status.value='已同步 · '+new Date().toLocaleTimeString()
  }catch(e){status.value=e instanceof TypeError?'离线 · 已在本机保存，联网后重试':String(e)}
  finally{pending.value=false}
}
function change(command:Command){
  vault.value=reduce(vault.value,command)
  save()
  status.value='已保存在本机，等待同步'
  void connect()
}
function add(){
  const draft=readDraft(input.value)
  if(!draft.text)return
  change({type:'add',day:dayKey(),draft,origin:'capture'})
  input.value=''
}
function edit(id:string,old:string){
  const text=prompt('修改任务',old)?.trim()
  if(text && text!==old)change({type:'edit',id,patch:{text}})
}
function disconnect(){
  if(!pending.value&&confirm('清除此浏览器的任务和密钥？未同步的修改将丢失。')){
    for(const name of ['key','base','mobile'])localStorage.removeItem('roster.'+name)
    location.reload()
  }
}
const code=location.hash.slice(1)
history.replaceState(null,'',location.pathname)
if(code&&!key.value){
  status.value='正在配对…'
  claim(code).then(k=>{recovery.value=k;return connect(k)}).catch(()=>status.value='配对失败，请在 Mac 上重新生成二维码')
}else void connect()
setInterval(()=>{day.value=dayKey();if(!document.hidden)void connect()},12000)
window.addEventListener('online',()=>void connect())
document.addEventListener('visibilitychange',()=>{if(!document.hidden)void connect()})
</script>
<template>
<header><b>册</b><span>ROSTER</span><button @click="connect()">{{status||'设备配对'}}</button></header>
<template v-if="key">
<h1>{{['今天','全部待办','收集箱'][tab]}} <small>{{rows.length}}</small></h1>
<nav><button v-for="(label,i) in ['今天','全部待办','收集箱']" :key="label" :class="{on:i===tab}" @click="tab=i">{{label}}</button></nav>
<form @submit.prevent="add"><input v-model="input" placeholder="写一件事，默认今天" maxlength="500"><button aria-label="添加">＋</button></form>
<p v-if="!rows.length">这里暂时没有任务。</p>
<article v-for="t in rows" :key="t.id" :class="{done:t.bucket==='done'}">
<button aria-label="切换完成状态" @click="change({type:'toggle',id:t.id})">{{t.bucket==='done'?'✓':'○'}}</button>
<button @click="edit(t.id,t.text)"><small v-if="t.plan.day && t.plan.day!==day">{{t.plan.day}}　</small><small v-if="t.plan.minute!=null">{{String(Math.floor(t.plan.minute/60)).padStart(2,'0')}}:{{String(t.plan.minute%60).padStart(2,'0')}}　</small>{{t.text}}</button>
</article>
<details><summary>添加到主屏幕与设备管理</summary>
<p>浏览器菜单 → 添加到主屏幕。若新图标打开后需要再次连接，请在 Mac 的「设备与同步」中复制恢复密钥。</p>
<button @click="disconnect">移除此设备的本地数据</button></details>
</template>
<template v-else><h1>连接你的册</h1>
<p>在 Mac 上打开「册 → 设置 → 设备与同步」，开启加密同步后，点击「添加手机」，用相机扫码。</p>
<p>也可以粘贴恢复密钥。只在你信任的设备上连接。</p>
<form @submit.prevent="connect(recovery)"><input type="password" v-model.trim="recovery" placeholder="恢复密钥"><button :disabled="pending">连接</button></form></template>
</template>
<style>
*{box-sizing:border-box}body{max-width:580px;margin:auto;padding:calc(30px + env(safe-area-inset-top)) 22px 60px;background:#f8f6ef;color:#302e29;font:16px system-ui}header,article,nav,form{display:flex;align-items:center;gap:12px}header,small,details,p{color:#797568;font-size:13px;line-height:1.8}b{padding:5px 8px;border-radius:7px;color:white;background:#ad402b;font:24px serif}header span{letter-spacing:.2em;font-size:11px}header button{margin-left:auto;font-size:12px}h1{font:600 36px serif;margin:38px 0 20px}button,input{color:inherit;font:inherit;cursor:pointer;background:none;border:none;padding:8px 0}nav button{font-size:14px;color:#797568}.on{color:#ad402b;border-bottom:2px solid}form{background:white;border:1px solid #e6e1d5;border-radius:12px;margin:20px 0 12px;padding:5px 14px}input{flex:1;min-width:0;outline:none}form button,article button:first-child{color:#ad402b;font-size:20px}article{border-bottom:1px solid #e3ded3;padding:6px 0}article button{text-align:left;line-height:1.65;overflow-wrap:anywhere}article button:first-child{min-width:30px;text-align:center}.done button:last-child{text-decoration:line-through;opacity:.55}details{margin-top:48px}
</style>
