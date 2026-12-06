// Try it out: chat with the same receptionist guests talk to, using the same tools and the same booking engine.
import type { Hono } from "hono";
import { config } from "../../config";
import { escapeHtml as h } from "../../lib/util";
import { current } from "../ctx";
import { field, href, icon, layout, pageHead, panel, toggle } from "../ui";
import { roomTypes } from "../../repo";

export function registerConsole(r: Hono) {
  r.get("/dashboard/console", (c) => {
    const p = current(c);
    if (!p) return c.redirect("/dashboard");
    const rooms = roomTypes.forProperty(p.id);
    const groups: [string, [string, string][]][] = [
      [
        "Book a room",
        [
          ["Do you have a room this Friday to Sunday for 2 people?", "Checks availability and quotes"],
          [`The ${rooms.at(-1)?.name ?? "best"} one please, my name is Amina Otieno.`, "Holds the room under a name"],
          ["Yes, confirm it.", "Confirms, texts the guest, asks for the deposit"],
        ],
      ],
      [
        "In Swahili",
        [
          ["Habari, mna chumba Ijumaa hii kwa watu wawili?", "Room for two this Friday?"],
          ["Bei ni ngapi kwa usiku mmoja?", "How much per night?"],
        ],
      ],
      [
        "Questions",
        [
          ["Is breakfast included?", "Answered from your FAQs"],
          ["How do I get there from Naivasha town?", "Answered from your directions"],
          ["Can I get a discount for a week?", "Should hand over to you"],
        ],
      ],
      [
        "Existing bookings",
        [
          ["I want to change my booking to next weekend.", "Finds and moves a booking"],
          ["Please cancel my booking.", "Cancels after confirming"],
        ],
      ],
    ];
    const scen = groups
      .map(([g, items]) => `<p class="sub-h" style="padding:0;margin:14px 0 6px">${g}</p><div class="scen">${items.map(([t, d]) => `<button type="button" data-say="${h(t)}"><span translate="no">${h(t)}</span><small>${h(d)}</small></button>`).join("")}</div>`)
      .join("");
    const live = config.mpesa.mode === "daraja" && !!config.mpesa.consumerKey;
    const body = `${pageHead("Try it out", "Chat with your receptionist the way a guest would. It uses the same knowledge, rates and availability as on the phone.")}
<div class="grid g-main">
 <section class="panel chatpanel"><header class="panel-h" style="padding-bottom:14px;border-bottom:1px solid var(--line)"><div class="chat-who"><span class="avatar">${icon("receptionist", 18)}</span><div><h2>${h(p.name)}</h2><p class="panel-sub" id="cstate">Connecting…</p></div></div>
 <div style="display:flex;gap:8px;align-items:center"><button class="btn btn-quiet btn-sm" id="reset" type="button">${icon("refresh", 15)}<span class="hide-s">New conversation</span></button></div></header>
 <div class="chatbox"><div class="chatlog" id="chat" aria-live="polite"></div>
 <form class="composer" id="composer"><label class="sr" for="msg">Message</label><input id="msg" autocomplete="off" placeholder="Type what a guest would say…" enterkeyhint="send"><button class="btn" aria-label="Send">${icon("send", 17)}<span class="hide-s">Send</span></button></form></div></section>
 <div class="stack">
  ${panel(
    "Pretend to be",
    `<div class="form">${field("Caller's phone number", `<input id="caller" type="tel" value="${h(p.owner_phone || "+254712345678")}" inputmode="tel">`, "Bookings, texts and the deposit prompt use this number.")}${toggle("tts", false, "Read replies aloud", "Uses your browser's voice, not the phone voice.")}</div>`,
  )}
  ${panel("Things to try", scen)}
  <p class="note ${live ? "warn" : ""}">${icon("info", 16)}<span>${
    live
      ? "This is not a simulation: bookings made here are real, texts are sent and a real M-Pesa prompt goes to the caller's number. Cancel test bookings afterwards."
      : "Bookings made here are real and appear under Bookings, marked “Test console”. M-Pesa is in demo mode, so deposits are simulated."
  }</span></p>
 </div>
</div>
<script>(()=>{
const slug=${JSON.stringify(p.slug)},bookings=${JSON.stringify(href("/dashboard/bookings", p))};let sid=Math.random().toString(36).slice(2),busy=false;
const chat=document.getElementById('chat'),msg=document.getElementById('msg'),st=document.getElementById('cstate');
function esc(s){const d=document.createElement('div');d.textContent=s;return d.innerHTML}
function add(role,text){const d=document.createElement('div');if(role==='sys'){d.className='sys';d.innerHTML=text}else{d.className='msg '+role;d.innerHTML='<span class="avatar">'+(role==='agent'?'AI':'You')+'</span><div><div class="bubble"></div></div>';d.querySelector('.bubble').textContent=text}
chat.appendChild(d);chat.scrollTop=chat.scrollHeight;if(role==='agent'&&document.querySelector('[name=tts]').checked&&'speechSynthesis' in window){speechSynthesis.cancel();speechSynthesis.speak(new SpeechSynthesisUtterance(text))}
const ref=role==='agent'&&text.match(/SD-[2-9A-HJ-NP-Z]{4}/);if(ref)add('sys','Booking '+esc(ref[0])+' saved. <a href="'+bookings+(bookings.includes('?')?'&':'?')+'q='+ref[0]+'">Open in Bookings</a>')}
async function post(message){const r=await fetch('/api/console',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({sessionId:sid,message,slug,caller:document.getElementById('caller').value})});if(!r.ok&&r.status!==400)throw new Error('The server answered '+r.status);return r.json()}
function typing(){const t=document.createElement('div');t.className='msg agent';t.innerHTML='<span class="avatar">AI</span><div><div class="bubble typing"><i></i><i></i><i></i></div></div>';chat.appendChild(t);chat.scrollTop=chat.scrollHeight;return t}
async function reset(){sid=Math.random().toString(36).slice(2);chat.innerHTML='';add('sys','New call from '+esc(document.getElementById('caller').value));st.textContent='Answering…';const t=typing();try{const r=await post('');t.remove();add('agent',r.reply||r.error);st.textContent='On the line'}catch(e){t.remove();add('sys','Could not reach the receptionist: '+esc(e.message));st.textContent='Offline'}}
async function send(text){text=text.trim();if(!text||busy)return;busy=true;msg.value='';add('guest',text);const t=typing();st.textContent='Thinking…';
 try{const r=await post(text);t.remove();add('agent',r.reply||r.error||'(no reply)');st.textContent='On the line';if(r.action&&r.action.type==='hangup'){add('sys','The receptionist ended the call.');st.textContent='Call ended'}}
 catch(e){t.remove();add('sys','Something went wrong: '+esc(e.message)+'. Try again.');st.textContent='On the line'}busy=false;msg.focus()}
document.getElementById('composer').addEventListener('submit',e=>{e.preventDefault();send(msg.value)});
document.getElementById('reset').addEventListener('click',reset);
document.querySelectorAll('[data-say]').forEach(b=>b.addEventListener('click',()=>{if(matchMedia('(max-width:900px)').matches){msg.value=b.dataset.say;window.scrollTo({top:0,behavior:'smooth'});msg.focus()}else send(b.dataset.say)}));
reset();})()</script>`;
    return c.html(layout({ title: "Try it out", p, active: "console", body }));
  });
}
