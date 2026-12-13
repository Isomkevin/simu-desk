// The Simu Desk stylesheet, shared by the owner dashboard, the admin panel and the operator console.
export const CSS = `
@font-face{font-family:"Bricolage";src:url(/assets/bricolage.woff2) format("woff2");font-weight:200 800;font-display:swap}
:root{
 --paper:#F2F5F2;--surface:#FFFFFF;--sunk:#E9EEEA;--ink:#14211C;--ink2:#4C5B54;--ink3:#7A8780;--line:#DCE3DE;--line2:#C9D3CC;
 --forest:#0E5A43;--forest-2:#0A4634;--forest-ink:#E6F2EC;--forest-tint:#E3EFE8;
 --acacia:#E0A23A;--acacia-tint:#FBEFD9;--acacia-ink:#7A4E05;
 --lake:#2F6690;--lake-tint:#E2ECF4;--clay:#B4412E;--clay-tint:#F8E4E0;
 --display:"Bricolage",ui-sans-serif,system-ui,sans-serif;
 --body:ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif;
 --r-s:6px;--r-m:10px;--r-l:16px;--shadow:0 1px 2px rgba(20,33,28,.06),0 8px 24px -12px rgba(20,33,28,.18);
 --s1:4px;--s2:8px;--s3:12px;--s4:16px;--s5:24px;--s6:32px;--s7:48px;
 --side:252px;--ease:cubic-bezier(.2,.7,.2,1)
}
*{box-sizing:border-box}
[hidden]{display:none!important}
html{-webkit-text-size-adjust:100%}
body{margin:0;background:var(--paper);color:var(--ink);font:15px/1.55 var(--body);font-feature-settings:"tnum" 1,"cv11" 1;-webkit-font-smoothing:antialiased}
a{color:var(--forest);text-underline-offset:3px}
h1,h2,h3{font-family:var(--display);font-weight:620;letter-spacing:-.012em;margin:0;color:var(--ink)}
h1{font-size:28px;line-height:1.15}h2{font-size:17px;line-height:1.3}h3{font-size:15px}
p{margin:0}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)}
.skip{position:absolute;left:-999px;top:8px;background:var(--ink);color:#fff;padding:8px 12px;border-radius:var(--r-s);z-index:99}.skip:focus{left:8px}
:focus-visible{outline:2px solid var(--forest);outline-offset:2px;border-radius:4px}
.i{flex:none;display:block}
.muted{color:var(--ink3)}.small{font-size:13px}.num{font-variant-numeric:tabular-nums}.nowrap{white-space:nowrap}
.app{display:grid;grid-template-columns:var(--side) 1fr;min-height:100vh}
.col{min-width:0}
main{padding:var(--s6) clamp(16px,4vw,48px) 96px;max-width:1320px;outline:none}

/* Sidebar */
.app{transition:grid-template-columns .32s var(--ease)}
.side{position:sticky;top:0;height:100vh;z-index:25;border-right:1px solid var(--line);background:linear-gradient(180deg,#F8FBF9 0%,var(--paper) 60%)}
.side-in{height:100%;overflow-y:auto;overflow-x:hidden;overscroll-behavior:contain;padding:20px 14px 14px;display:flex;flex-direction:column;gap:16px;scrollbar-width:thin;scrollbar-color:var(--line2) transparent}
.side-in::-webkit-scrollbar{width:6px}
.side-in::-webkit-scrollbar-track{background:transparent}
.side-in::-webkit-scrollbar-thumb{background:var(--line2);border-radius:999px;border:1px solid transparent;background-clip:padding-box}
.side-in::-webkit-scrollbar-thumb:hover{background:var(--ink3);background-clip:padding-box}
.side-in>*{flex-shrink:0}
.brand{display:flex;align-items:center;gap:11px;text-decoration:none;color:var(--ink);font-family:var(--display);font-weight:680;font-size:18px;letter-spacing:-.01em;padding:0 9px;white-space:nowrap}
.brand svg{border-radius:9px;flex:none;box-shadow:0 2px 8px -2px rgba(14,90,67,.45);transition:transform .3s var(--ease)}
.brand:hover svg{transform:rotate(-6deg) scale(1.06)}
.lodge{display:flex;align-items:center;gap:10px;padding:0 9px;min-width:0}
.lodge-av{flex:none;width:30px;height:30px;border-radius:9px;display:grid;place-items:center;background:var(--forest-tint);color:var(--forest);font:650 12px var(--display);box-shadow:inset 0 0 0 1px rgba(14,90,67,.12)}
.lodge-name{font-size:13.5px;font-weight:560;color:var(--ink2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}
.lodge-switch{flex:1;min-width:0}
.lodge-switch select{width:100%;font-size:13px;min-height:34px;padding:5px 8px}
.side nav{display:flex;flex-direction:column;gap:12px}
.nav-g{display:flex;flex-direction:column;gap:2px}
.nav-gl{position:relative;display:flex;align-items:center;height:22px;margin:0;padding:0 14px;font-size:11px;letter-spacing:.08em;text-transform:uppercase;color:var(--ink3);font-weight:650;white-space:nowrap;overflow:hidden;transition:color .2s var(--ease)}
.nav-gl:after{content:"";position:absolute;left:14px;right:14px;top:50%;height:1px;background:var(--line2);opacity:0;transition:opacity .2s var(--ease)}
.nav-a{position:relative;display:flex;align-items:center;gap:12px;height:40px;padding:0 14px;border-radius:var(--r-m);color:var(--ink2);text-decoration:none;font-weight:520;white-space:nowrap;overflow:hidden;transition:background .18s,color .18s,box-shadow .18s}
.nav-a .i{transition:transform .25s var(--ease)}
.nav-a span{transition:opacity .2s var(--ease)}
.nav-n{margin-left:auto;min-width:20px;height:20px;padding:0 6px;border-radius:10px;background:#B4532A;color:#fff;font:700 11.5px/20px system-ui,sans-serif;font-style:normal;text-align:center}
.side-min .nav-n{position:absolute;top:4px;left:28px;margin:0;min-width:16px;height:16px;line-height:16px;font-size:10px;padding:0 4px}
.nav-a:hover{background:rgba(14,90,67,.07);color:var(--ink)}
.nav-a:hover .i{transform:scale(1.1)}
.nav-a.on{background:var(--surface);color:var(--forest);box-shadow:inset 0 0 0 1px var(--line),0 1px 2px rgba(20,33,28,.05),0 8px 16px -10px rgba(14,90,67,.4);font-weight:620}
.nav-a.on:before{content:"";position:absolute;left:0;top:11px;bottom:11px;width:3px;border-radius:0 3px 3px 0;background:var(--forest)}
.side-foot{margin-top:auto;display:flex;align-items:center;gap:8px;padding:12px 9px 0;border-top:1px solid var(--line);font-size:12px;color:var(--ink3);white-space:nowrap;transition:opacity .2s var(--ease)}
.side kbd,.side-tip kbd{font:600 11px/1 var(--body);padding:3px 6px;border-radius:5px;border:1px solid var(--line2);border-bottom-width:2px;background:var(--surface);color:var(--ink2)}
.side-toggle{position:absolute;top:24px;right:-14px;z-index:2;width:28px;height:28px;padding:0;border-radius:50%;border:1px solid var(--line2);background:var(--surface);color:var(--ink2);display:grid;place-items:center;cursor:pointer;box-shadow:0 1px 2px rgba(20,33,28,.08),0 6px 14px -6px rgba(20,33,28,.3);transition:background .18s,color .18s,border-color .18s,transform .18s var(--ease)}
.side-toggle:hover{background:var(--forest);border-color:var(--forest);color:#fff;transform:scale(1.1)}
.side-toggle:active{transform:scale(.95)}
.side-toggle .i{transition:transform .32s var(--ease)}
.side-tip{position:fixed;z-index:90;left:0;top:0;display:flex;align-items:center;gap:8px;padding:7px 11px;border-radius:9px;background:var(--ink);color:#fff;font:600 12.5px/1.2 var(--body);white-space:nowrap;pointer-events:none;opacity:0;transform:translateX(-6px);transition:opacity .15s,transform .18s var(--ease);box-shadow:var(--shadow)}
.side-tip:before{content:"";position:absolute;left:-4px;top:50%;width:8px;height:8px;margin-top:-4px;background:var(--ink);transform:rotate(45deg);border-radius:2px}
.side-tip.show{opacity:1;transform:none}
.side-tip kbd{background:rgba(255,255,255,.14);border-color:rgba(255,255,255,.25);color:#E6F2EC}
@media (min-width:901px){
 html.side-min{--side:76px}
 html.side-min .side-in{scrollbar-width:none}
 html.side-min .side-in::-webkit-scrollbar{display:none}
 html.side-min .side-toggle .i{transform:rotate(180deg)}
 html.side-min .brand span,html.side-min .nav-a span,html.side-min .status>span:last-child,html.side-min .lodge-name,html.side-min .side-foot{opacity:0;pointer-events:none}
 html.side-min .lodge-switch{opacity:0;visibility:hidden;transition:opacity .15s,visibility 0s linear .3s}
 html.side-min .side .status{min-height:44px;justify-content:center}
 html.side-min .nav-gl{color:transparent}html.side-min .nav-gl:after{opacity:1}
}
@media (max-width:900px){.side-toggle,.side-tip{display:none}}
.status{display:flex;gap:11px;align-items:center;padding:10px 18px;border-radius:var(--r-m);text-decoration:none;color:var(--ink);border:1px solid var(--line);background:var(--surface);white-space:nowrap}
.side .status{overflow:hidden;min-height:56px}
.status>span:last-child{display:flex;flex-direction:column;line-height:1.25;min-width:0;transition:opacity .2s var(--ease)}.status b{font-weight:620;font-size:14px}.status small{font-size:12px;color:var(--ink3)}
.status .dot{width:9px;height:9px;border-radius:50%;flex:none}
.status.on .dot{background:#2BAE73;box-shadow:0 0 0 4px rgba(43,174,115,.18);animation:pulse 2.4s var(--ease) infinite}
.status.off{border-color:#EBC98E;background:var(--acacia-tint)}.status.off .dot{background:var(--acacia)}
@keyframes pulse{50%{box-shadow:0 0 0 7px rgba(43,174,115,0)}}

.top{display:none}
.tabs{display:none}

/* Page header */
.ph{display:flex;justify-content:space-between;align-items:flex-end;gap:16px;flex-wrap:wrap;margin-bottom:var(--s5)}
.ph-sub{color:var(--ink2);margin-top:6px;max-width:68ch}
.ph-actions{display:flex;gap:8px;flex-wrap:wrap}
.back{display:inline-flex;align-items:center;gap:4px;font-size:14px;text-decoration:none;color:var(--ink2);margin-bottom:10px}.back:hover{color:var(--forest)}

/* Panels */
.panel{background:var(--surface);border:1px solid var(--line);border-radius:var(--r-l);min-width:0}
.panel-h{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:12px;padding:16px 20px 0}
.panel-h h2{display:flex;align-items:center;gap:8px}
.panel-sub{color:var(--ink3);font-size:13px;margin-top:2px}
.panel-b{padding:16px 20px 20px}
.panel-flush{padding:8px 0 4px}
.panel.alert{border-color:#EBC98E;background:linear-gradient(var(--acacia-tint),var(--acacia-tint)) top/100% 4px no-repeat,var(--surface)}
.panel.danger{border-color:#E3B3AA;background:linear-gradient(var(--clay),var(--clay)) left/3px 100% no-repeat,var(--surface)}
.stack{display:flex;flex-direction:column;gap:var(--s4)}
.grid{display:grid;gap:var(--s4)}
.g-main{grid-template-columns:minmax(0,1.6fr) minmax(0,1fr)}
.g-2{grid-template-columns:repeat(2,minmax(0,1fr))}
.g-3{grid-template-columns:repeat(3,minmax(0,1fr))}
.link-more{font-size:14px;font-weight:550;text-decoration:none;display:inline-flex;align-items:center;gap:2px;white-space:nowrap}
.link-more:hover{text-decoration:underline}

/* Buttons */
.btn{display:inline-flex;align-items:center;justify-content:center;gap:7px;min-height:38px;padding:0 15px;border-radius:var(--r-s);border:1px solid var(--forest);background:var(--forest);color:#fff;font:600 14px/1 var(--body);text-decoration:none;cursor:pointer;white-space:nowrap;transition:background .15s,border-color .15s,transform .08s}
.btn:hover{background:var(--forest-2);border-color:var(--forest-2)}
.btn:active{transform:translateY(1px)}
.btn[disabled],.btn.busy{opacity:.55;pointer-events:none}
.btn-quiet{background:var(--surface);color:var(--ink);border-color:var(--line2)}
.btn-quiet:hover{background:var(--sunk);border-color:var(--line2)}
.btn-danger{background:var(--surface);color:var(--clay);border-color:#E3B3AA}.btn-danger:hover{background:var(--clay-tint);border-color:var(--clay)}
.btn-danger-solid{background:var(--clay);border-color:var(--clay);color:#fff}.btn-danger-solid:hover{background:#963423;border-color:#963423}
.btn-sm{min-height:32px;padding:0 11px;font-size:13px}
.btn-block{width:100%}
.btn-icon{display:inline-grid;place-items:center;width:38px;height:38px;border-radius:var(--r-s);border:0;background:transparent;color:var(--ink2);cursor:pointer}
.btn-icon:hover{background:var(--sunk);color:var(--ink)}
form{margin:0}
.inline{display:inline}

/* Badges */
.badge{display:inline-flex;align-items:center;gap:5px;padding:2px 9px;border-radius:999px;font-size:12.5px;font-weight:600;line-height:1.6;white-space:nowrap;background:var(--sunk);color:var(--ink2)}
.badge.ok{background:var(--forest-tint);color:var(--forest)}
.badge.warn{background:var(--acacia-tint);color:var(--acacia-ink)}
.badge.bad{background:var(--clay-tint);color:var(--clay)}
.badge.info{background:var(--lake-tint);color:var(--lake)}
.badge.brand{background:var(--forest);color:#fff}
.badges{display:flex;gap:6px;flex-wrap:wrap}

/* Forms */
.field{display:flex;flex-direction:column;gap:6px;min-width:0}
.field-l{font-size:13.5px;font-weight:600;color:var(--ink)}
.field-h{font-size:12.5px;color:var(--ink3);line-height:1.45}
input,select,textarea{font:inherit;font-size:15px;color:var(--ink);padding:9px 12px;border:1px solid var(--line2);border-radius:var(--r-s);width:100%;background:var(--surface);min-height:40px;transition:border-color .15s,box-shadow .15s}
textarea{resize:vertical;min-height:84px;line-height:1.5}
input:focus,select:focus,textarea:focus{outline:none;border-color:var(--forest);box-shadow:0 0 0 3px rgba(14,90,67,.15)}
input:user-invalid,textarea:user-invalid{border-color:var(--clay)}
input[readonly]{background:var(--sunk);color:var(--ink2)}
.form{display:flex;flex-direction:column;gap:var(--s4)}
.form-row{display:grid;gap:var(--s4);grid-template-columns:repeat(auto-fit,minmax(180px,1fr))}
.form-foot{display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap;padding-top:4px}
.prefix{display:flex;align-items:stretch}.prefix span{display:grid;place-items:center;padding:0 10px;border:1px solid var(--line2);border-right:0;border-radius:var(--r-s) 0 0 var(--r-s);background:var(--sunk);color:var(--ink2);font-size:14px}.prefix input{border-radius:0 var(--r-s) var(--r-s) 0}
.tgl{display:flex;gap:12px;align-items:flex-start;cursor:pointer}
.tgl input{position:absolute;opacity:0;width:1px;height:1px}
.tgl-ui{flex:none;width:40px;height:24px;border-radius:999px;background:var(--line2);position:relative;transition:background .2s;margin-top:1px}
.tgl-ui:after{content:"";position:absolute;top:3px;left:3px;width:18px;height:18px;border-radius:50%;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,.2);transition:transform .2s var(--ease)}
.tgl input:checked+.tgl-ui{background:var(--forest)}.tgl input:checked+.tgl-ui:after{transform:translateX(16px)}
.tgl input:focus-visible+.tgl-ui{outline:2px solid var(--forest);outline-offset:2px}
.tgl-l{display:block;font-weight:600}
.copy{display:flex;gap:8px}.copy input{font-size:13px}

/* Filter bar */
.fbar{display:flex;gap:12px;align-items:center;flex-wrap:wrap;margin-bottom:var(--s4)}
.search{position:relative;flex:1 1 260px;max-width:420px;display:flex;align-items:center}
.search .i{position:absolute;left:12px;color:var(--ink3)}
.search input{padding-left:36px;padding-right:36px}
.search kbd{position:absolute;right:10px;font:12px var(--body);color:var(--ink3);border:1px solid var(--line2);border-radius:4px;padding:0 5px}
.chips{display:flex;gap:6px;flex-wrap:wrap}
.chip{display:inline-flex;gap:6px;align-items:center;min-height:34px;padding:0 12px;border-radius:999px;border:1px solid var(--line2);background:var(--surface);color:var(--ink2);font:550 13.5px var(--body);cursor:pointer}
.chip span{font-size:12px;color:var(--ink3)}
.chip:hover{border-color:var(--ink3)}
.chip.on{background:var(--ink);border-color:var(--ink);color:#fff}.chip.on span{color:#C8D2CC}

/* Lists (rows that become cards on phones) */
.list{display:flex;flex-direction:column}
.row{display:grid;align-items:center;gap:12px 20px;padding:14px 20px;border-top:1px solid var(--line);text-decoration:none;color:inherit;position:relative}
.list>.row:first-child{border-top:0}
a.row:hover,.row.click:hover{background:#F8FAF8}
.row-main{min-width:0}
.row-t{font-weight:600;display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.row-s{color:var(--ink3);font-size:13.5px;margin-top:1px}
.row-r{text-align:right}
.row .clip{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.avatar{width:38px;height:38px;border-radius:50%;display:grid;place-items:center;font:650 13px var(--display);background:var(--forest-tint);color:var(--forest);flex:none}
.avatar.call{background:var(--sunk);color:var(--ink2)}
.avatar.missed{background:var(--clay-tint);color:var(--clay)}
.avatar.booked{background:var(--forest-tint);color:var(--forest)}
.avatar.back{background:var(--lake-tint);color:var(--lake)}
.hidden-by-filter{display:none!important}
.list-foot{padding:12px 20px;border-top:1px solid var(--line);font-size:14px}
.no-results{display:none;padding:28px 20px;text-align:center;color:var(--ink3)}
.no-results.show{display:block}

/* Empty states */
.empty{display:flex;flex-direction:column;align-items:center;text-align:center;gap:6px;padding:32px 20px;color:var(--ink3)}
.empty .i{color:var(--line2);margin-bottom:4px}
.empty-t{color:var(--ink);font-weight:620}
.empty-d{max-width:46ch;font-size:14px}
.empty .btn{margin-top:10px}

/* Today */
.hello{display:flex;justify-content:space-between;align-items:flex-end;gap:16px;flex-wrap:wrap;margin-bottom:var(--s5)}
.hello h1{font-size:32px}
.hello p{color:var(--ink2);margin-top:6px}
.facts{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));border:1px solid var(--line);border-radius:var(--r-l);background:var(--surface);margin-bottom:var(--s4)}
.fact{padding:16px 20px;border-left:1px solid var(--line);text-decoration:none;color:inherit}
.fact:first-child{border-left:0}
a.fact:hover{background:#F8FAF8}
.fact-n{font:640 26px/1.1 var(--display);letter-spacing:-.02em}
.fact-n small{font-size:15px;color:var(--ink3);font-weight:500}
.fact-l{font-size:13.5px;color:var(--ink2);margin-top:4px}
.attn{display:flex;flex-direction:column}
.attn-i{display:flex;gap:14px;align-items:flex-start;padding:14px 20px;border-top:1px solid var(--line)}
.attn-i:first-child{border-top:0}
.attn-ic{width:34px;height:34px;border-radius:50%;display:grid;place-items:center;flex:none;background:var(--acacia-tint);color:var(--acacia-ink)}
.attn-ic.bad{background:var(--clay-tint);color:var(--clay)}
.attn-ic.info{background:var(--lake-tint);color:var(--lake)}
.attn-b{flex:1;min-width:0}
.attn-b p{color:var(--ink2);font-size:14px}
.attn-a{display:flex;gap:8px;flex-wrap:wrap;margin-top:10px}
.calm{display:flex;gap:12px;align-items:center;padding:18px 20px;color:var(--ink2)}
.calm .i{color:var(--forest)}

/* The key board: every physical room is a key */
.keys{display:flex;flex-direction:column}
.key-row{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:6px 16px;align-items:center;padding:14px 20px;border-top:1px solid var(--line)}
.key-row:first-child{border-top:0}
.key-name{font-weight:620}
.key-meta{font-size:13px;color:var(--ink3)}
.key-set{display:flex;gap:5px;flex-wrap:wrap;justify-content:flex-end}
.key{width:22px;height:30px;border-radius:5px 5px 9px 9px;border:1.5px solid var(--line2);background:var(--surface);position:relative}
.key:before{content:"";position:absolute;left:50%;top:6px;width:6px;height:6px;margin-left:-3px;border-radius:50%;border:1.5px solid currentColor;opacity:.5}
.key.free{color:#AEBBB3;border-color:#B9C5BD}
.key.booked{background:var(--forest);border-color:var(--forest);color:#fff}
.key.held{background:var(--acacia-tint);border-color:var(--acacia);color:var(--acacia-ink)}
.key.closed{background:repeating-linear-gradient(135deg,var(--sunk) 0 4px,#DCE3DE 4px 6px);border-color:var(--line2);color:var(--ink3)}
.key.other{background:var(--lake);border-color:var(--lake);color:#fff}
.legend{display:flex;gap:14px;flex-wrap:wrap;font-size:12.5px;color:var(--ink2);padding:12px 20px;border-top:1px solid var(--line)}
.legend span{display:inline-flex;gap:6px;align-items:center}
.legend i{width:11px;height:14px;border-radius:3px 3px 5px 5px;border:1.5px solid var(--line2);display:block}
.legend i.booked{background:var(--forest);border-color:var(--forest)}.legend i.other{background:var(--lake);border-color:var(--lake)}
.legend i.closed{background:repeating-linear-gradient(135deg,var(--sunk) 0 3px,#DCE3DE 3px 5px)}.legend i.held{background:var(--acacia-tint);border-color:var(--acacia)}

/* Calendar grid */
.cal-nav{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.cal-range{font:620 16px var(--display);min-width:170px;text-align:center}
.cal-wrap{overflow-x:auto;-webkit-overflow-scrolling:touch;border-radius:0 0 var(--r-l) var(--r-l)}
.cal{border-collapse:separate;border-spacing:0;width:100%;min-width:760px}
.cal th,.cal td{border-top:1px solid var(--line);border-left:1px solid var(--line);padding:0;text-align:center}
.cal thead th{border-top:0;padding:10px 4px;font-weight:550;font-size:12.5px;color:var(--ink2);background:var(--surface)}
.cal thead th b{display:block;font:640 17px var(--display);color:var(--ink)}
.cal thead th.today b{color:#fff;background:var(--forest);border-radius:999px;width:30px;height:30px;line-height:30px;margin:2px auto 0}
.cal thead th.wkend{background:#F8FAF8}
.cal .rt{position:sticky;left:0;z-index:2;background:var(--surface);text-align:left;padding:10px 14px;border-left:0;min-width:150px;max-width:190px}
.cal .rt b{display:block;font-weight:620;font-size:14px}.cal .rt small{color:var(--ink3);font-size:12px}
.cell{text-decoration:none;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px;width:100%;min-height:64px;border:0;background:transparent;font:inherit;cursor:pointer;color:var(--ink);padding:6px 2px}
.cell:hover{background:#F3F7F4}
.cell .fr{font:640 15px var(--display)}
.cell .of{font-size:11px;color:var(--ink3)}
.cell .pips{display:flex;gap:2px;justify-content:center;flex-wrap:wrap;max-width:60px}
.cell .pips i{width:7px;height:9px;border-radius:2px 2px 3px 3px;border:1px solid var(--line2);display:block}
.cell .pips i.booked{background:var(--forest);border-color:var(--forest)}.cell .pips i.other{background:var(--lake);border-color:var(--lake)}.cell .pips i.closed{background:var(--line2)}.cell .pips i.held{background:var(--acacia)}
.cell.full{background:var(--sunk)}.cell.full .fr{color:var(--ink3)}
.cell.over{background:var(--clay-tint)}.cell.over .fr{color:var(--clay)}
.cell.sel{box-shadow:inset 0 0 0 2px var(--forest)}
.cal td.wkend .cell:not(.full):not(.over){background:#FAFBFA}
.day-h{display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap}

/* Transcript */
.convo{display:flex;flex-direction:column;gap:14px;padding:20px}
.msg{display:flex;gap:10px;max-width:78%}
.msg .who{font-size:12px;color:var(--ink3);margin-bottom:3px;display:flex;gap:6px}
.msg .bubble{padding:10px 14px;border-radius:14px;white-space:pre-wrap;line-height:1.5}
.msg.guest .bubble{background:var(--sunk);border-top-left-radius:4px}
.msg.agent{margin-left:auto;flex-direction:row-reverse;text-align:left}
.msg.agent .bubble{background:var(--forest);color:#F2FAF6;border-top-right-radius:4px}
.msg.agent .who{justify-content:flex-end}
.msg .avatar{width:30px;height:30px;font-size:11px;margin-top:18px}
.msg.agent .avatar{background:var(--forest-tint)}
.sys summary{cursor:pointer;list-style:none}.sys summary::-webkit-details-marker{display:none}.sys[open]{border-radius:var(--r-m);text-align:left}.sys code{display:block;margin-top:6px;background:transparent;white-space:pre-wrap;font-size:11.5px}
.sys{overflow-wrap:anywhere;align-self:center;font-size:12.5px;color:var(--ink3);background:var(--paper);border:1px dashed var(--line2);border-radius:999px;padding:3px 12px;max-width:90%;text-align:center}
mark{background:#FCE7A9;color:inherit;border-radius:2px}
.kv{display:grid;grid-template-columns:auto 1fr;gap:10px 16px;font-size:14px}
.kv dt{color:var(--ink3)}.kv dd{margin:0;font-weight:550;min-width:0;overflow-wrap:anywhere}

/* Console */
.chatbox{display:flex;flex-direction:column;height:min(620px,calc(100vh - 260px));min-height:420px}
.chatlog{flex:1;overflow:auto;display:flex;flex-direction:column;gap:12px;padding:20px;background:#FAFBFA;border-bottom:1px solid var(--line)}
.composer{display:flex;gap:8px;padding:12px}
.typing{display:inline-flex;gap:4px;padding:12px 14px}.typing i{width:6px;height:6px;border-radius:50%;background:var(--ink3);animation:blink 1.2s infinite}.typing i:nth-child(2){animation-delay:.2s}.typing i:nth-child(3){animation-delay:.4s}
@keyframes blink{50%{opacity:.25}}
.scen{display:flex;flex-direction:column;gap:6px}
.scen button{text-align:left;border:1px solid var(--line);background:var(--surface);border-radius:var(--r-m);padding:10px 12px;font:inherit;font-size:14px;cursor:pointer;color:var(--ink)}
.scen button:hover{border-color:var(--forest);background:#F8FBF9}
.scen button small{display:block;color:var(--ink3);font-size:12px}

/* Checklist / readiness */
.meter{height:8px;border-radius:999px;background:var(--sunk);overflow:hidden}.meter i{display:block;height:100%;background:var(--forest);border-radius:999px;transition:width .6s var(--ease)}
.steps{display:flex;flex-direction:column}
.step{display:flex;gap:14px;padding:16px 20px;border-top:1px solid var(--line);align-items:flex-start}
.step:first-child{border-top:0}
.step-ic{width:28px;height:28px;border-radius:50%;display:grid;place-items:center;flex:none;border:1.5px solid var(--line2);color:var(--ink3);font:640 13px var(--display)}
.step.done .step-ic{background:var(--forest);border-color:var(--forest);color:#fff}
.step.warn .step-ic{background:var(--acacia-tint);border-color:var(--acacia);color:var(--acacia-ink)}
.step-b{flex:1;min-width:0}.step-b p{color:var(--ink2);font-size:14px;margin-top:2px}
.step-b .btn{margin-top:10px}
.codes{display:grid;gap:8px}
.code-r{display:grid;grid-template-columns:1fr auto;gap:10px;align-items:center;padding:10px 12px;border:1px solid var(--line);border-radius:var(--r-m)}
.code-r b{font-weight:600;font-size:14px}.code-r code{font:600 15px ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;letter-spacing:.02em;color:var(--forest)}
code{font:13px ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;background:var(--sunk);padding:1px 6px;border-radius:4px;overflow-wrap:anywhere}
.note{display:flex;gap:10px;padding:12px 14px;border-radius:var(--r-m);background:var(--lake-tint);color:#1F4A6B;font-size:14px}
.note.warn{background:var(--acacia-tint);color:var(--acacia-ink)}
.note.ok{background:#E3F4EA;color:#14502F}
.task-when{margin-right:8px;white-space:nowrap}
.task-meta{color:var(--ink3,#6B7671);font-size:12.5px;margin-top:2px}
.sim-steps{margin:0 0 14px;padding-left:20px;color:var(--ink2);font-size:14.5px}
.sim-steps li+li{margin-top:8px}
.sim-steps b{color:var(--ink)}
.pin-row{display:flex;gap:8px;align-items:center}
.pin-row input{flex:1}
.rule-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:14px;margin:4px 0 12px}
.rule-g{border:0;margin:0;padding:0;min-width:0}
.rule-g legend{font-weight:650;font-size:14px;margin-bottom:6px;padding:0}
.rule-opts{display:grid;gap:6px}
.radio-row{display:flex;gap:10px;align-items:flex-start;padding:10px 12px;border:1px solid var(--line,#E3E8E5);border-radius:var(--r-m);cursor:pointer}
.radio-row:has(input:checked){border-color:#1F8A52;background:#F1FAF4}
.radio-row input{flex:none;width:18px;height:18px;min-height:0;margin:2px 0 0;padding:0;accent-color:#1F8A52;box-shadow:none}
.radio-row>span{flex:1;text-align:left}
.radio-row b{display:block;font-size:14px}
.note .i{margin-top:2px}
.prose{color:var(--ink2);font-size:14.5px;max-width:70ch}
.prose p+p{margin-top:8px}
.tabsbar{display:flex;gap:4px;border-bottom:1px solid var(--line);margin-bottom:var(--s5);overflow-x:auto}
.tabsbar a{padding:10px 14px;text-decoration:none;color:var(--ink2);font-weight:550;border-bottom:2px solid transparent;white-space:nowrap}
.tabsbar a.on{color:var(--forest);border-color:var(--forest)}
.room-card{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:16px;padding:18px 20px;border-top:1px solid var(--line)}
.room-card:first-child{border-top:0}
.price{font:640 22px var(--display);letter-spacing:-.01em}.price small{font:500 13px var(--body);color:var(--ink3)}
.facts-inline{display:flex;gap:16px;flex-wrap:wrap;font-size:13.5px;color:var(--ink2);margin-top:6px}
.facts-inline span{display:inline-flex;gap:6px;align-items:center}
.faq{padding:14px 20px;border-top:1px solid var(--line);display:grid;grid-template-columns:minmax(0,1fr) auto;gap:12px}
.faq:first-child{border-top:0}
.faq b{display:block}
.faq p{color:var(--ink2);font-size:14px;margin-top:2px}
.preview{font:13px/1.6 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;white-space:pre-wrap;background:var(--sunk);padding:16px;border-radius:var(--r-m);max-height:420px;overflow:auto;color:var(--ink2)}
details.more>summary{cursor:pointer;font-weight:600;color:var(--forest);list-style:none;display:inline-flex;gap:6px;align-items:center}
details.more>summary::-webkit-details-marker{display:none}
details.more[open]>summary{margin-bottom:12px}
.int{display:grid;grid-template-columns:auto minmax(0,1fr) auto;gap:14px;align-items:center;padding:16px 20px;border-top:1px solid var(--line)}
.int:first-child{border-top:0}
.brain-a{display:flex;flex-wrap:wrap;gap:6px;justify-content:flex-end;align-items:center}
.brain-a form{display:contents}
.brain-note{padding:10px 20px;border-top:1px solid var(--line)}
.brain-add{padding:16px 20px;border-top:1px solid var(--line)}
.kind-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(190px,1fr));gap:10px;margin-top:8px}
.kind-card{display:grid;gap:4px;align-content:start;text-align:left;padding:12px 14px;border:1px solid var(--line2);border-radius:var(--r-m);background:var(--surface);font:inherit;color:var(--ink);cursor:pointer}
.kind-card:hover,.kind-card:focus-visible{border-color:var(--ink2)}
.banner{padding:12px 16px;border-radius:var(--r-m);margin-bottom:var(--s4);font-size:14px;border:1px solid var(--line)}
.banner.bad{background:#FBEAE6;border-color:#EBB8AC;color:#7A2414}
.usage-big{font-size:28px;font-weight:650;margin:0 0 10px;letter-spacing:-.01em}.usage-big .muted{font-size:16px;font-weight:450}
.facts-3{grid-template-columns:repeat(3,minmax(0,1fr));margin-bottom:0}
.usage-list{list-style:none;margin:0;padding:0;display:grid;gap:12px}
.usage-list li{display:grid;grid-template-columns:1fr auto;gap:4px 12px;align-items:center;font-size:14px}
.usage-list li i{grid-column:1/-1;height:6px;border-radius:999px;background:var(--forest);opacity:.75}
.usage-list.plain li form{display:contents}
.choice{border:0;margin:0;padding:0;display:grid;gap:8px}
.choice-c{display:flex;gap:12px;align-items:flex-start;padding:12px 14px;border:1px solid var(--line2);border-radius:var(--r-m);cursor:pointer;background:var(--surface)}
.choice-c:has(input:checked){border-color:var(--forest);box-shadow:0 0 0 1px var(--forest)}
.live-dot{display:inline-block;width:8px;height:8px;border-radius:50%;background:#2E9D5B;margin-right:6px;animation:pulse 1.4s ease-in-out infinite}
@keyframes pulse{50%{opacity:.35}}
@media (prefers-reduced-motion:reduce){.live-dot{animation:none}}
.lang-list{display:grid;gap:8px}
.lang-row{display:flex;gap:12px;align-items:flex-start;justify-content:space-between;padding:12px 14px;border:1px solid var(--line2);border-radius:var(--r-m);background:var(--surface)}
.lang-row:has(.lang-pick input:checked){border-color:var(--forest);box-shadow:0 0 0 1px var(--forest)}
.lang-pick{display:flex;gap:12px;align-items:flex-start;cursor:pointer;flex:1;min-width:0}
.lang-pick input,.lang-first input{width:auto;min-height:0;margin:3px 0 0;accent-color:var(--forest);flex:none}
.lang-pick>span{display:grid;gap:2px}
.lang-why{display:block}
.lang-side{display:grid;gap:8px;justify-items:end;flex:none}
.lang-first{display:flex;gap:6px;align-items:center;font-size:13px;color:var(--ink2);cursor:pointer;white-space:nowrap}
.lang-first input{margin:0}
.lang-out{margin-top:14px;padding:14px;border-radius:var(--r-m);background:var(--sunk);display:grid;gap:8px}
.lang-out audio{width:100%}
.lang-reply{font-size:15.5px;line-height:1.5}
.linkbtn{background:none;border:0;padding:0;color:var(--forest);font:inherit;font-weight:600;cursor:pointer;display:inline-flex;align-items:center;gap:3px}
.cap-tbl td,.cap-tbl th{vertical-align:top}
.cap-tbl .badge{font-size:11.5px}
@media (max-width:640px){.lang-row{flex-direction:column}.lang-side{justify-items:start;grid-auto-flow:column;align-items:center}}
.tab-n{display:inline-grid;place-items:center;min-width:18px;height:18px;padding:0 5px;border-radius:999px;background:var(--forest);color:#fff;font-size:11px;font-weight:650;margin-left:4px;vertical-align:1px}
.ac-list{list-style:none;margin:0;padding:0}
.ac-item{display:grid;grid-template-columns:150px minmax(0,1fr) auto;gap:8px 18px;align-items:start;padding:14px 20px;border-top:1px solid var(--line)}
.ac-item:first-child{border-top:0}
.ac-when{display:grid;gap:2px;font-variant-numeric:tabular-nums}
.ac-main p{margin:2px 0 0}
.ac-actions{display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end}.ac-actions form{display:contents}
form:not(:has(input[name=when][value=at]:checked)) .ac-at{display:none}
@media (max-width:720px){.ac-item{grid-template-columns:1fr}.ac-actions{justify-content:flex-start}}
.choice-row{grid-template-columns:repeat(auto-fit,minmax(140px,1fr))}
.choice legend{margin-bottom:6px}
.choice-c input{width:auto;flex:none;margin:3px 0 0;accent-color:var(--forest);min-height:0}
.choice-c>span{display:grid;gap:2px;text-align:left}
.tabs.admin-tabs{grid-template-columns:repeat(3,1fr)}
@media (max-width:720px){.facts-3{grid-template-columns:1fr}}
.spend-meter{display:grid;gap:6px;margin-bottom:14px}
.spend-meter .row-t{display:flex;justify-content:space-between;gap:12px}
.meter.warn i{background:var(--acacia)}.meter.bad i{background:#C2452D}
.spark{display:flex;align-items:flex-end;gap:2px;height:72px;margin:8px 0 4px}
.spark i{flex:1;min-width:3px;background:var(--forest);opacity:.8;border-radius:2px 2px 0 0}
.tbl td.num,.tbl th.num{text-align:right;white-space:nowrap}
.spend-limits .g-3{grid-template-columns:repeat(3,minmax(0,1fr))}
@media (max-width:720px){.spend-limits .g-3,.spend-limits .g-2{grid-template-columns:1fr}}
.tbl-wrap{overflow-x:auto;margin-top:10px}
.login-wrap{min-height:100vh;display:grid;place-items:center;padding:24px}.login-card{width:min(420px,100%)}.login-card h1{font-size:24px;margin:0 0 6px}.nav-btn{width:100%;background:none;border:0;cursor:pointer;font:inherit;text-align:left}
.keys-tbl td,.keys-tbl th{vertical-align:top}.keys-tbl td:first-child,.keys-tbl th:first-child{padding-left:20px}.keys-tbl td:last-child,.keys-tbl th:last-child{padding-right:20px}
.keys-tbl tr.grp th{background:var(--sunk);color:var(--ink);font-weight:620;padding-top:8px;padding-bottom:8px;vertical-align:middle}
.inline-select select{min-height:32px;font-size:13px;padding:4px 8px;width:auto}
.keyswitch{width:min(460px,calc(100% - 32px))}
.keyswitch .ks-box{background:var(--surface);border-radius:var(--r-l);padding:22px;box-shadow:var(--shadow)}
.confirm.keyswitch form{background:none;padding:0;box-shadow:none;border-radius:0;display:inline}
.keyswitch p{color:var(--ink2);margin-top:8px}.keyswitch .ks-kicker{margin:0 0 6px;font-size:13px;font-weight:600;color:var(--clay)}
.tbl{border-collapse:collapse;width:100%;font-variant-numeric:tabular-nums}
.tbl th{text-align:left;font-weight:550;color:var(--ink2);padding:6px 10px 6px 0;border-bottom:1px solid var(--line)}
.tbl td{padding:7px 10px 7px 0;border-bottom:1px solid var(--line)}
.talk-log{max-height:46vh;overflow:auto;display:grid;gap:6px;margin:12px 0;font-size:14px}
.talk-l{margin:0;padding:8px 10px;border-radius:var(--r-s);background:var(--sunk)}
.talk-l.guest{justify-self:end;max-width:85%}
.talk-l.agent{max-width:85%}
.talk-l.tool{font-size:12px;color:var(--ink2);background:none;padding:2px 10px}
@media (max-width:720px){.brain-row{grid-template-columns:auto minmax(0,1fr)}.brain-row .brain-a{grid-column:1/-1;justify-content:flex-start}}
.int-extra{grid-column:2/-1;display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:20px;align-items:start}
.wa-link{display:grid;grid-template-columns:120px minmax(0,1fr);gap:14px;align-items:start}
.wa-hook .row-t{margin-top:0!important}
@media (max-width:900px){.int-extra{grid-column:1/-1;grid-template-columns:1fr}}
.wa-qr{background:#fff;border:1px solid var(--line);border-radius:var(--r-m);padding:6px;line-height:0}
.wa-qr svg{width:100%;height:auto}
.wa-actions{display:flex;flex-wrap:wrap;gap:6px;margin:8px 0 0}
@media (max-width:520px){.wa-link{grid-template-columns:1fr}.wa-qr{max-width:160px}}
.int-logo{width:40px;height:40px;border-radius:var(--r-m);display:grid;place-items:center;background:var(--sunk);color:var(--ink2);font:700 13px var(--display)}
.feed{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:10px 16px;padding:12px 0;border-top:1px solid var(--line)}
.feed:first-child{border-top:0}

/* Sheets and dialogs */
dialog{border:0;padding:0;color:var(--ink);background:transparent;max-width:none;max-height:none}
dialog::backdrop{background:rgba(20,33,28,.38)}
.sheet{position:fixed;inset:0 0 0 auto;margin:0;height:100%;width:min(480px,100%)}
.sheet.wide{width:min(640px,100%)}
.sheet-in{height:100%;background:var(--surface);display:flex;flex-direction:column;box-shadow:-12px 0 40px -12px rgba(20,33,28,.3)}
.sheet[open] .sheet-in{animation:slideIn .28s var(--ease)}
.sheet[open]::backdrop{animation:fade .2s}
.sheet-h{display:flex;justify-content:space-between;align-items:flex-start;gap:12px;padding:18px 20px;border-bottom:1px solid var(--line)}
.sheet-b{padding:20px;overflow:auto;flex:1}
@keyframes slideIn{from{transform:translateX(24px);opacity:.4}}
@keyframes slideUp{from{transform:translateY(32px);opacity:.4}}
@keyframes fade{from{opacity:0}}
.confirm{margin:auto;width:min(420px,calc(100% - 32px))}
.confirm form{background:var(--surface);border-radius:var(--r-l);padding:22px;box-shadow:var(--shadow)}
.confirm p{color:var(--ink2);margin-top:8px}
.confirm-a{display:flex;gap:8px;justify-content:flex-end;margin-top:20px}
.confirm[open] form{animation:pop .18s var(--ease)}
@keyframes pop{from{transform:scale(.97);opacity:0}}
.toasts{position:fixed;left:50%;bottom:24px;transform:translateX(-50%);display:flex;flex-direction:column;gap:8px;z-index:60;width:min(460px,calc(100% - 32px))}
.toast{display:flex;gap:10px;align-items:flex-start;background:var(--ink);color:#fff;padding:12px 14px;border-radius:var(--r-m);box-shadow:var(--shadow);font-size:14px;animation:slideUp .25s var(--ease)}
.toast.err{background:var(--clay)}
.toast .i{margin-top:1px;flex:none}
.flash-sync{animation:flash 1.2s var(--ease)}
@keyframes flash{from{background:var(--acacia-tint)}}

/* Rows per list type */
.b-row{grid-template-columns:38px minmax(150px,1.3fr) minmax(170px,1.5fr) minmax(110px,.8fr) minmax(150px,1fr) 100px}
.b-head{padding-top:10px;padding-bottom:10px;font-size:13px;color:var(--ink3);font-weight:550;background:#FAFBFA;border-radius:var(--r-l) var(--r-l) 0 0}
.b-row-c,.g-row{grid-template-columns:38px minmax(0,1fr) auto}
.c-row{grid-template-columns:38px minmax(150px,.8fr) minmax(0,2.2fr) 130px}
.c-out,.g-row .row-r,.b-row-c .row-r{justify-self:end}
.c-row .row-t,.g-row .row-t{white-space:nowrap}
.m-row{grid-template-columns:38px minmax(0,1fr) auto;align-items:start}
.m-row-c{grid-template-columns:minmax(0,1fr) auto;align-items:start}
.m-body{display:block;font-size:14px;color:var(--ink2);margin:3px 0 2px;overflow-wrap:anywhere}
.b-amt{text-align:right}
.b-src{text-align:right}
.ref{font:600 12px var(--body);color:var(--ink3);background:var(--sunk);padding:1px 7px;border-radius:999px;letter-spacing:.02em}
.c-sum{min-width:0;font-size:14px}
.clip2{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;color:var(--ink)}
.bad-t{color:var(--clay)}
.key-side{display:flex;gap:12px;align-items:center;justify-content:flex-end;flex-wrap:wrap}
.quote{min-height:22px;font-size:14px;color:var(--ink2)}.quote b{color:var(--ink);font-family:var(--display);font-size:16px}
.sub-h{display:flex;align-items:center;gap:7px;font-size:13.5px;font-weight:620;color:var(--ink2);padding:14px 20px 4px}
.sub-h span{color:var(--ink3);font-weight:500}
.pad{padding:4px 20px 12px}
.day-lists{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));border-top:1px solid var(--line)}
.day-lists>div{border-left:1px solid var(--line);min-width:0}.day-lists>div:first-child{border-left:0}
.day-lists .row{padding:10px 16px}
.stay{display:grid;grid-template-columns:1fr auto 1fr;align-items:center;gap:12px;padding:14px;background:var(--paper);border-radius:var(--r-m)}
.stay-d{display:flex;flex-direction:column;gap:1px}.stay-d:last-child{text-align:right}
.stay-d b{font:640 18px var(--display)}
.stay-n{display:flex;gap:6px;align-items:center;color:var(--ink2);font-size:13.5px;font-weight:550;padding:4px 10px;border:1px dashed var(--line2);border-radius:999px;background:var(--surface)}
.avatar.lg{width:52px;height:52px;font-size:18px}
.b-head-id{display:flex;gap:14px;align-items:center}
.b-head-id .ph-sub{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.rx{display:flex;justify-content:space-between;align-items:center;gap:20px;flex-wrap:wrap;padding:22px 24px;border-radius:var(--r-l);border:1px solid var(--line);background:var(--surface)}
.rx.on{background:linear-gradient(90deg,var(--forest-tint),var(--surface) 70%);border-color:#BFD8CB}
.rx.off{background:var(--acacia-tint);border-color:#EBC98E}
.rx-l{display:flex;gap:16px;align-items:flex-start;max-width:70ch}
.rx-l h2{font-size:21px}.rx-l p{color:var(--ink2);margin-top:4px}
.rx-dot{width:14px;height:14px;border-radius:50%;margin-top:8px;flex:none;background:var(--acacia)}
.rx.on .rx-dot{background:#2BAE73;box-shadow:0 0 0 5px rgba(43,174,115,.18);animation:pulse 2.4s var(--ease) infinite}
.greet{padding:12px 14px;border-left:3px solid var(--forest);background:var(--paper);border-radius:0 var(--r-m) var(--r-m) 0;margin-bottom:10px}
.greet-h{display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-bottom:4px}
.greet p{font-style:italic;color:var(--ink2)}
.rules{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:12px;font-size:14px;color:var(--ink2)}
.rules li{display:flex;gap:10px}.rules .i{color:var(--forest);margin-top:2px}
.ready-h{display:flex;justify-content:space-between;align-items:baseline;gap:10px;flex-wrap:wrap;margin-bottom:10px}
.ready-h b{font:640 18px var(--display)}
.checks{list-style:none;margin:16px 0 0;padding:0;display:flex;flex-direction:column;gap:10px;font-size:14px}
.checks li{display:flex;gap:10px}.checks .i{margin-top:3px;color:var(--acacia-ink)}.checks li.done .i{color:var(--forest)}
.checks li.done b{color:var(--ink2);font-weight:550}
.suggest{padding:14px 20px 18px;border-top:1px solid var(--line)}
.suggest .chips{margin-top:8px}
.suggest .chip{font-weight:500}
.faq-a{display:flex;gap:4px;align-items:flex-start}
.room-side{text-align:right;display:flex;flex-direction:column;align-items:flex-end;gap:2px}
.room-acts{display:flex;gap:6px;margin-top:12px;flex-wrap:wrap;justify-content:flex-end}
.cal-intro{padding:4px 20px 16px;display:flex;justify-content:space-between;gap:16px;align-items:flex-start;flex-wrap:wrap}
.cal-intro .prose{flex:1 1 420px}
.cal-acts{display:flex;gap:8px}
.cal-room{padding:18px 20px;border-top:1px solid var(--line)}
.cal-room-h{display:flex;gap:10px;align-items:baseline;margin-bottom:14px}
.cal-room-h h3{font-size:16px}
.feed-a{display:flex;gap:6px;align-items:flex-start}
.links{display:flex;flex-direction:column;gap:16px}
.linkrow{display:flex;flex-direction:column;gap:6px}
.how{margin-top:8px}
.int details{grid-column:2/-1}
.i.inl{display:inline-block;vertical-align:-2px;margin-right:4px}
.chat-who{display:flex;gap:12px;align-items:center}
.chatpanel{overflow:hidden;align-self:start}
.step.next{background:#F8FBF9}
.step.next .step-ic{border-color:var(--forest);color:var(--forest)}
@media (min-width:901px){.int{grid-template-columns:auto minmax(0,1fr) minmax(0,1.1fr)}.int details{grid-column:auto}}
@media (max-width:1180px){.b-row{grid-template-columns:38px minmax(0,1.2fr) minmax(0,1.4fr) auto}.b-src,.b-amt{display:none}.b-head span:nth-child(4),.b-head span:nth-child(6){display:none}}
@media (max-width:900px){
 .b-head{display:none}
 .b-row,.c-row{grid-template-columns:38px minmax(0,1fr) auto;align-items:start}
 .b-row .b-stay,.c-row .c-sum{grid-column:2/-1;grid-row:2}
 .b-row .b-status{grid-column:3;grid-row:1;justify-content:flex-end}
 .b-row .b-status .badge+.badge{display:none}
 .c-row .c-out{grid-column:3;grid-row:1}
 .day-lists{grid-template-columns:1fr}.day-lists>div{border-left:0;border-top:1px solid var(--line)}.day-lists>div:first-child{border-top:0}
 .rx{padding:18px}.rx form,.rx .btn{width:100%}
 .hide-s{display:none}
 .cal-room{padding:16px}
 .stay-d b{font-size:16px}
 .cal-range{min-width:0;font-size:15px}
 .chat-who h2{font-size:15px}
}

/* Dashboard phone */
.fab{position:fixed;right:24px;bottom:24px;z-index:40;display:inline-flex;align-items:center;gap:8px;min-height:46px;padding:0 18px;border-radius:999px;border:0;background:var(--ink);color:#fff;font:600 14px var(--body);cursor:pointer;box-shadow:var(--shadow)}
.fab:hover{background:#24352E}
.fab.live{background:#2BAE73;animation:pulse 2.4s var(--ease) infinite}
.sp{display:flex;flex-direction:column;align-items:center;gap:10px}
.sp-device{position:relative;width:322px;max-width:100%;border-radius:46px;padding:11px;background:linear-gradient(150deg,#3A4440,#141A18 55%,#0B0F0D);box-shadow:0 0 0 1.5px #59645F inset,0 0 0 3px #0B0F0D inset,0 24px 50px -18px rgba(10,25,18,.55),0 4px 12px rgba(0,0,0,.2)}
.sp-device:before,.sp-device:after{content:"";position:absolute;left:-3px;width:3px;border-radius:2px 0 0 2px;background:#2C3532}
.sp-device:before{top:110px;height:44px}.sp-device:after{top:166px;height:44px}
.sp-notch{position:absolute;top:21px;left:50%;transform:translateX(-50%);width:96px;height:27px;border-radius:16px;background:#000;z-index:2}
.sp-screen{position:relative;border-radius:36px;overflow:hidden;background:radial-gradient(130% 70% at 50% 0%,#24413A,#0F1714 70%);color:#EEF4F1;padding:14px 18px 22px;min-height:600px;display:flex;flex-direction:column}
.sp-device[data-state=incall] .sp-screen{background:radial-gradient(130% 70% at 50% 0%,#1E5A41,#0C1712 72%)}
.sp-device[data-state=incoming] .sp-screen{background:radial-gradient(130% 70% at 50% 0%,#3D5A50,#121A17 70%)}
.sp-bar{display:flex;justify-content:space-between;align-items:center;font:600 13px var(--body);padding:3px 10px 0;height:24px}
.sp-bar-r{display:flex;gap:6px;align-items:center}
.sp-sig{width:16px;height:10px;background:linear-gradient(90deg,#fff 0 3px,transparent 3px 4.3px,#fff 4.3px 7.3px,transparent 7.3px 8.6px,#fff 8.6px 11.6px,transparent 11.6px 12.9px,#fff 12.9px 16px);clip-path:polygon(0 70%,25% 70%,25% 50%,52% 50%,52% 28%,80% 28%,80% 0,100% 0,100% 100%,0 100%)}
.sp-bat{width:23px;height:11px;border:1.5px solid rgba(255,255,255,.6);border-radius:3.5px;position:relative}
.sp-bat:after{content:"";position:absolute;inset:1.5px;right:5px;background:#fff;border-radius:1.5px}
.sp-co{display:flex;align-items:center;gap:10px;margin:16px 0 6px;padding:9px 11px;border-radius:14px;background:rgba(255,255,255,.07);border:1px solid rgba(255,255,255,.08);cursor:pointer;position:relative}
.sp-co input{position:absolute;opacity:0;pointer-events:none}
.sp-co-knob{flex:none;width:38px;height:22px;border-radius:12px;background:rgba(255,255,255,.18);position:relative;transition:.2s}
.sp-co-knob:after{content:"";position:absolute;top:2px;left:2px;width:18px;height:18px;border-radius:50%;background:#fff;transition:.2s;box-shadow:0 1px 3px rgba(0,0,0,.4)}
.sp-co input:checked+.sp-co-knob{background:linear-gradient(90deg,#E7A325,#F5C35A)}
.sp-co input:checked+.sp-co-knob:after{left:18px}
.sp-co input:focus-visible+.sp-co-knob{outline:2px solid #F5C35A;outline-offset:2px}
.sp-co-t{display:flex;flex-direction:column;gap:1px;min-width:0}
.sp-co-t b{font:700 13px var(--body)}.sp-co-t small{font-size:11px;opacity:.65;line-height:1.3}
.sp-co:has(input:checked) .sp-co-t b{color:#F5C35A}
.sp-who{display:flex;flex-direction:column;align-items:center;padding:12px 0 4px}
.sp-avatar{width:62px;height:62px;border-radius:50%;display:flex;align-items:center;justify-content:center;font:600 22px var(--display);background:linear-gradient(160deg,#6E8A7F,#40564D);color:#fff;margin-bottom:8px}
.sp-device[data-state=incoming] .sp-avatar{animation:spRing 1.3s infinite}
@keyframes spRing{0%,100%{box-shadow:0 0 0 0 rgba(255,255,255,.35)}50%{box-shadow:0 0 0 14px rgba(255,255,255,0)}}
.sp-status{text-align:center;color:rgba(238,244,241,.72);font-size:13px;min-height:19px;margin:0}
.sp-status[data-tone=ok]{color:#7FE3B0}.sp-status[data-tone=bad]{color:#FF9C8F}
.sp-num{width:100%;font:500 28px var(--display);text-align:center;letter-spacing:.03em;min-height:46px;background:transparent;border:0;color:#fff;outline:0;padding:4px 0}
.sp-num::placeholder{color:rgba(255,255,255,.28)}
.sp-timer{text-align:center;font:600 15px var(--display);color:#7FE3B0;min-height:20px;margin:0}
.sp-ai{margin:4px 0 8px;padding:10px 12px;border-radius:14px;background:rgba(245,184,61,.1);border:1px solid rgba(245,184,61,.32)}
.sp-ai-h{display:flex;align-items:center;gap:7px;font-size:12px}
.sp-ai-h i{width:7px;height:7px;border-radius:50%;background:#F5B83D;box-shadow:0 0 8px #F5B83D;animation:pulse 1.4s infinite}
.sp-ai-h b{flex:1;color:#F5C35A}.sp-ai-h a{color:#FCE7B6;font-size:11.5px}
.sp-ai-lines{display:grid;grid-template-columns:1fr auto 1fr auto;align-items:center;gap:6px;margin:8px 0 6px;font-size:10.5px;opacity:.8}
.sp-ai-meter{height:4px;border-radius:2px;background:rgba(255,255,255,.12);overflow:hidden}
.sp-ai-meter i{display:block;height:100%;width:0;background:#F5C35A;transition:width .08s}
.sp-ai-said{margin:0;font-size:12.5px;line-height:1.4;color:#FCE7B6}
.sp-keys{display:grid;grid-template-columns:repeat(3,64px);gap:13px 22px;justify-content:center;margin:8px 0 6px}
.sp-device[data-state=incall] .sp-keys{grid-template-columns:repeat(3,52px);gap:8px 22px}
.sp-device[data-state=incall] .sp-key{width:52px;height:52px}
.sp-device[data-state=incoming] .sp-keys,.sp-device[data-state=calling] .sp-keys{visibility:hidden}
.sp-key{width:64px;height:64px;border-radius:50%;border:0;background:rgba(255,255,255,.13);color:#fff;cursor:pointer;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:1px;transition:background .12s}
.sp-key small:after{content:attr(data-l)}.sp-key span{font:400 26px/1 var(--body)}.sp-key small{font:700 8.5px/1 var(--body);letter-spacing:.16em;opacity:.7;min-height:9px}
.sp-key:hover{background:rgba(255,255,255,.2)}.sp-key:active{background:rgba(255,255,255,.34)}
.sp-actions{display:flex;gap:30px;justify-content:center;align-items:center;margin-top:auto;padding-top:10px}
.sp-round{width:66px;height:66px;border-radius:50%;border:0;display:inline-flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;color:#fff;cursor:pointer;transition:transform .12s,filter .12s}
.sp-round:hover{filter:brightness(1.08)}.sp-round:active{transform:scale(.94)}
.sp-round[hidden]{display:none}
.sp-call,.sp-answer{background:#34C759}
.sp-answer{animation:spAccept 1.2s infinite}
@keyframes spAccept{0%,100%{box-shadow:0 0 0 0 rgba(52,199,89,.6)}50%{box-shadow:0 0 0 14px rgba(52,199,89,0)}}
.sp-hangup{background:#FF3B30}.sp-hangup svg{transform:rotate(135deg)}
.sp-mute{width:56px;height:56px;background:rgba(255,255,255,.14)}.sp-mute small{font-size:10px}.sp-mute.on{background:#fff;color:#14211C}
.sp-home{width:118px;height:5px;border-radius:3px;background:rgba(255,255,255,.55);margin:14px auto 0}
.install-a{margin:10px 0 6px}
.install p+p{margin-top:8px}

/* Responsive */
@media (max-width:1180px){.g-main{grid-template-columns:1fr}.g-3{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media (max-width:900px){
 .app{grid-template-columns:1fr}
 .side{display:none}
 .top{display:flex;align-items:center;justify-content:space-between;gap:10px;position:sticky;top:0;z-index:20;padding:10px 16px;padding-top:max(10px,env(safe-area-inset-top));background:rgba(242,245,242,.92);backdrop-filter:blur(10px);border-bottom:1px solid var(--line)}
 .top .brand{font-size:16px;padding:0;min-width:0}.top .brand span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
 .top .status{padding:6px 10px;gap:8px;flex:none}.top .status small{display:none}.top .status b{font-size:13px}
 .tabs{display:grid;grid-template-columns:repeat(5,1fr);position:fixed;left:0;right:0;bottom:0;z-index:30;background:rgba(255,255,255,.96);backdrop-filter:blur(10px);border-top:1px solid var(--line);padding-bottom:env(safe-area-inset-bottom)}
 .tab{display:flex;flex-direction:column;align-items:center;gap:3px;padding:8px 2px 7px;font:550 11.5px var(--body);color:var(--ink3);text-decoration:none;border:0;background:none;cursor:pointer;min-height:56px;justify-content:center}
 .tab.on{color:var(--forest)}
 .tab.on .i{stroke-width:2.2}
 main{padding:20px 16px 110px}
 h1{font-size:24px}.hello h1{font-size:26px}
 .ph{margin-bottom:var(--s4)}
 .ph-actions{width:100%}.ph-actions .btn{flex:1}
 .g-2,.g-3{grid-template-columns:1fr}
 .facts{grid-template-columns:repeat(2,minmax(0,1fr))}
 .fact:nth-child(3){border-left:0}.fact:nth-child(n+3){border-top:1px solid var(--line)}
 .sheet{inset:auto 0 0 0;width:100%;height:auto;max-height:92vh}
 .sheet.wide{width:100%}
 .sheet-in{border-radius:var(--r-l) var(--r-l) 0 0;box-shadow:0 -12px 40px -12px rgba(20,33,28,.3);max-height:92vh}
 .sheet[open] .sheet-in{animation:slideUp .28s var(--ease)}
 .sheet-b{padding-bottom:max(20px,env(safe-area-inset-bottom))}
 .toasts{bottom:84px}
 .fab{right:14px;bottom:calc(72px + env(safe-area-inset-bottom));min-height:44px;padding:0 15px}
 .msg{max-width:92%}
 .panel-h{padding:14px 16px 0}.panel-b{padding:14px 16px 16px}
 .row,.attn-i,.key-row,.room-card,.faq,.int,.step{padding-left:16px;padding-right:16px}
 .search{max-width:none}
 .search kbd{display:none}
 .chips{overflow-x:auto;flex-wrap:nowrap;width:100%;padding-bottom:2px}
 .chip{flex:none}
 .btn{min-height:44px}.btn-sm{min-height:38px}
 .chatbox{height:calc(100vh - 250px)}
 .int{grid-template-columns:auto minmax(0,1fr)}.int>:last-child{grid-column:1/-1}
}
@media (max-width:520px){.key-row{grid-template-columns:1fr}.key-set{justify-content:flex-start}.room-card{grid-template-columns:1fr}}
@media (prefers-reduced-motion:reduce){*,*:before,*:after{animation:none!important;transition:none!important}}
`;
