(() => {
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const menu = $('.menu-toggle');
  const mobileNav = $('#mobile-menu');
  menu.addEventListener('click', () => {
    const expanded = menu.getAttribute('aria-expanded') === 'true';
    menu.setAttribute('aria-expanded', String(!expanded));
    mobileNav.hidden = expanded;
  });
  $$('#mobile-menu a').forEach(link => link.addEventListener('click', () => { mobileNav.hidden = true; menu.setAttribute('aria-expanded', 'false'); }));
  $('#year').textContent = new Date().getFullYear();

  const examples = [
    {title:'The conversation cut', category:'motion', body:'A concept for turning a great conversation into a moment that stands on its own.', demo:true},
    {title:'The big idea', category:'podcast', body:'A social-first concept that brings the best part of a longer story to the front.', demo:true},
    {title:'Off the record', category:'motion', body:'A podcast-inspired edit concept with a bold visual point of view.', demo:true},
    {title:'The creator edit', category:'stream', body:'An original visual concept exploring personality-led content for the feed.', demo:true}
  ];
  let projects = examples.map((item, index) => ({...item, slotIndex:index}));
  let slotProjects = projects;
  let cmsProjects = [];
  let activeFilter = 'all';
  const grid = $('#project-grid');
  const dialog = $('#project-dialog');
  const imagePositions = ['0% 0%', '100% 0%', '0% 100%', '100% 100%'];
  const heroDefaults = [
    {title:'Raj Shamani — Podcast culture', category:'Podcast culture', body:'AI-generated illustrative portrait, not a client relationship or endorsement.', demo:true, slotIndex:0, hero:true},
    {title:'MrBeast — YouTube entertainment', category:'YouTube entertainment', body:'AI-generated illustrative portrait, not a client relationship or endorsement.', demo:true, slotIndex:1, hero:true},
    {title:'IShowSpeed — Stream highlights', category:'Stream highlights', body:'AI-generated illustrative portrait, not a client relationship or endorsement.', demo:true, slotIndex:2, hero:true}
  ];
  let heroProjects = heroDefaults;
  function applyImage(element, url, onReady) {
    const source = safeUrl(url); if (!source) return;
    const probe = new Image();
    probe.onload = () => { if (element.isConnected) onReady(source); };
    probe.onerror = () => {};
    probe.src = source;
  }
  function setCustomBackground(element, source) {
    element.style.backgroundImage = `linear-gradient(0deg,#1e1917a8,transparent 50%),url(${JSON.stringify(source)})`;
    element.style.backgroundSize = 'cover'; element.style.backgroundPosition = 'center';
    element.style.setProperty('--custom-image',element.style.backgroundImage);
    element.classList.add('has-custom-image');
  }
  function rebuildProjects() { projects = [...slotProjects, ...cmsProjects]; renderProjects(); }
  function safeUrl(value) {
    if (!value) return '';
    try { const u = new URL(value, location.origin); return ['http:', 'https:'].includes(u.protocol) ? u.href : ''; } catch { return ''; }
  }
  function projectCategory(project) { return String(project.category || 'work').toLowerCase(); }
  function matches(project, filter) {
    if (filter === 'all') return true;
    const category = projectCategory(project);
    if (filter === 'motion') return /motion|video|edit|podcast|clip/.test(category);
    if (filter === 'podcast') return /podcast/.test(category);
    if (filter === 'stream') return /stream/.test(category);
    return category === filter;
  }
  function openProject(project, index) {
    $('.dialog-kicker', dialog).textContent = (project.demo ? 'CONCEPT PROJECT / ' : 'PROJECT / ') + (project.category || 'CREATIVE WORK').toUpperCase();
    $('h2', dialog).textContent = project.title || 'Untitled project';
    $('p', dialog).textContent = project.body || 'A closer look at this project.';
    const art = $('.dialog-image', dialog);
    const image = safeUrl(project.image);
    const position = imagePositions[(project.slotIndex ?? index) % imagePositions.length];
    art.style.backgroundImage = project.hero ? "url('/media/creator-editorial.webp')" : "url('/media/warm-portraits.webp')";
    art.style.aspectRatio = project.hero ? "2/3" : "9/16";
    art.style.backgroundSize = project.hero ? "300% 100%" : "200% 200%";
    art.style.backgroundPosition = project.hero ? ['0% 0%','50% 0%','100% 0%'][project.slotIndex] : position;
    const key = String(Date.now()) + Math.random(); art.dataset.imageKey = key;
    if (image) applyImage(art, image, source => { if (art.dataset.imageKey === key) { art.style.backgroundImage = `url(${JSON.stringify(source)})`; art.style.backgroundSize = 'cover'; art.style.backgroundPosition = 'center'; } });
    let external = $('.dialog-video', dialog);
    if (external) external.remove();
    const oldVideo = $('.dialog-player', dialog); if(oldVideo) oldVideo.remove();
    const url = safeUrl(project.url);
    if(url && /\.(mp4|webm)(?:[?#]|$)/i.test(url)){const player=document.createElement('video');player.className='dialog-player';player.src=url;player.controls=true;player.playsInline=true;player.preload='metadata';art.after(player);}
    if (url) { external = document.createElement('a'); external.className = 'text-link dialog-video'; external.href = url; external.target = '_blank'; external.rel = 'noopener noreferrer'; external.textContent = 'VIEW PROJECT'; $('.dialog-content', dialog).append(external); }
    if (typeof dialog.showModal === 'function') dialog.showModal(); else dialog.setAttribute('open', '');
  }
  function renderProjects() {
    grid.replaceChildren();
    const visible = projects.map((project, index) => ({project, index})).filter(({project}) => matches(project, activeFilter));
    if (!visible.length) { const empty = document.createElement('p'); empty.className = 'demo-note'; empty.textContent = 'Nothing in this category yet. Explore all work to see more.'; grid.append(empty); return; }
    visible.forEach(({project, index}) => {
      const card = document.createElement('article'); card.className = 'project-card';
      const visual = document.createElement('button'); visual.className = 'project-visual'; visual.type = 'button'; visual.setAttribute('aria-label', 'View ' + (project.title || 'project'));
      visual.style.setProperty('--position', imagePositions[(project.slotIndex ?? index) % imagePositions.length]);
      const image = safeUrl(project.image);
      const tag = document.createElement('span'); tag.className = 'demo-tag'; tag.textContent = project.url ? 'VIDEO' : 'DEMO VISUAL';
      if (image) applyImage(visual, image, source => { setCustomBackground(visual, source); tag.textContent = (project.category || 'CREATIVE WORK').toUpperCase(); });
      const arrow = document.createElement('span'); arrow.className = 'project-arrow'; arrow.setAttribute('aria-hidden', 'true'); arrow.textContent = '▶'; visual.append(tag, arrow);
      visual.addEventListener('click', () => openProject(project, index));
      const info = document.createElement('div'); info.className = 'project-info';
      const text = document.createElement('div'); const title = document.createElement('h3'); title.textContent = project.title || 'Untitled project';
      const category = document.createElement('p'); category.textContent = (project.category || 'Creative work') + (project.demo ? ' / Concept' : ''); text.append(title, category);
      info.append(text); card.append(visual,info); grid.append(card);
    });
  }
  $$('.filters button').forEach(button => button.addEventListener('click', () => {
    activeFilter = button.dataset.filter;
    $$('.filters button').forEach(item => { const selected = item === button; item.classList.toggle('active', selected); item.setAttribute('aria-pressed', String(selected)); });
    renderProjects();
  }));
  $('.dialog-close', dialog).addEventListener('click', () => dialog.close ? dialog.close() : dialog.removeAttribute('open'));
  $('.dialog-contact', dialog).addEventListener('click', () => dialog.close ? dialog.close() : dialog.removeAttribute('open'));
  dialog.addEventListener('close',()=>{const player=$('.dialog-player',dialog);if(player){player.pause();player.currentTime=0;}});
  dialog.addEventListener('click', event => { if (event.target === dialog && dialog.close) dialog.close(); });
  renderProjects();
  $$('.hero-image').forEach((button, index) => button.addEventListener('click', () => openProject(heroProjects[index], index)));
  fetch('/api/mediaslots').then(response => { if (!response.ok) throw new Error(); return response.json(); }).then(data => {
    const slots = Array.isArray(data.slots) ? data.slots : [];
    function slotFor(id) { return slots.find(slot => slot.id === id) || {}; }
    function mergeSlot(base, slot, index) {
      return { ...base, title:slot.title || base.title, category:slot.category || base.category,
        body:slot.description || base.body, image:slot.imageUrl || '', url:slot.videoUrl || '',
        demo:!(slot.imageUrl || slot.videoUrl), slotIndex:index };
    }
    heroProjects = heroDefaults.map((base,index) => mergeSlot(base, slotFor(`hero-${index+1}`), index));
    $$('.hero-image').forEach((button,index) => {
      const item = heroProjects[index]; const label = $('.image-label',button);
      button.setAttribute('aria-label', 'View ' + item.title);
      label.firstElementChild.textContent = item.category;
      label.lastElementChild.textContent = item.url ? 'View clip' : 'AI illustration';
      if (item.image) applyImage(button,item.image,source => { setCustomBackground(button,source); label.lastElementChild.textContent = 'VIEW PROJECT'; });
    });
    slotProjects = examples.map((base,index) => mergeSlot(base,slotFor(`work-${index+1}`),index));
    rebuildProjects();
  }).catch(() => {});
  const defaultArticles=[
    {category:'Creative thinking', title:'Good creative doesn’t ask for attention. It earns it.', body:'The first seconds of a clip are a promise. Give viewers a clear reason to stay: a surprising observation, a direct question, or a real payoff. Don’t use a hook that the content cannot deliver.\n\nStart with the original story, not a trendy transition. Find a moment with a beginning, a shift in understanding, and a satisfying ending. Trim pauses only when doing so preserves the intention and meaning of the speaker.\n\nBefore publishing, watch once without sound and once without captions. Make sure the pacing is clear in both versions. Measure what you can verify, learn from the response, and then make the next edit better.'},
    {category:'Behind the work', title:'From a rough idea to something that moves.', body:'A podcast, livestream, or interview can contain many possible angles. Begin by identifying its strongest ideas. Keep a simple timestamp list, noting what happens, why the moment matters, and who might care.\n\nBuild a rough cut first. Then experiment with framing, captions and supporting imagery. Captions should be easy to read on small screens, and important dialogue should never be obscured by music or effects.\n\nReview the story before polishing the transitions. Make sure the finished clip is accurate and respects the permissions of the source content. Share a review link with the creator, make revisions, then prepare the final version for the intended platform.'},
    {category:'The big picture', title:'Made for the feed, remembered beyond it.', body:'Short-form content works best as part of a consistent creative strategy. Define your core topics, audience, and objectives before deciding how many clips to publish.\n\nGive every clip a purpose. Some clips introduce a new idea, some invite a conversation, and others help the audience understand a complex subject. Maintain a consistent visual identity without making every piece feel identical.\n\nTest different approaches rather than promising virality. Track verified views and engagement where available, but also pay attention to qualitative feedback and whether the content is reaching the intended audience. Sustainable growth comes from learning, not a single lucky post.'}
  ];
  const articleDialog=$('#article-dialog');
  function readArticle(item){$('.dialog-kicker',articleDialog).textContent=(item.category||'Blog').toUpperCase();$('#article-title',articleDialog).textContent=item.title;$('.article-body',articleDialog).replaceChildren(...String(item.body||'').split(/\n\s*\n/).map(t=>{const p=document.createElement('p');p.textContent=t;return p;}));articleDialog.showModal();}
  $('.dialog-close',articleDialog).addEventListener('click',()=>articleDialog.close());
  articleDialog.addEventListener('click',e=>{if(e.target===articleDialog)articleDialog.close();});
  function articleButton(parent,item){let b=document.createElement('button');b.className='article-read';b.type='button';b.textContent='READ ARTICLE';b.addEventListener('click',()=>readArticle(item));parent.append(b);}
  $$('.journal-grid article').forEach((article,i)=>{if(defaultArticles[i])articleButton(article,defaultArticles[i]);});
  const form = $('#contact-form'), budget = $('#campaign-budget'), list = $('#platform-list');
  const submit = $('.builder-submit',form);
  let activeUser=null;
  const authPrompt=$('#campaign-auth');
  fetch('/api/me',{cache:'no-store'}).then(r=>r.ok?r.json():null).then(data=>{
    activeUser=data?.user||null;
    if(activeUser){
      $$('.login-link,.mobile-login').forEach(link=>{link.textContent='Dashboard';link.href='/app';});
      $$('.signup-link,.mobile-signup').forEach(link=>link.remove());
    }
    if(activeUser?.role==='client'){
      form.elements.name.value=activeUser.name||'';
      form.elements.email.value=activeUser.email;
      authPrompt.hidden=true;submit.hidden=false;updateBudget();
    }else if(activeUser){
      authPrompt.textContent='Only client accounts can submit campaign requests. Open your dashboard to manage your work.';
    }
  }).catch(()=>{});
  let plans=[], selected=new Set(), initialized=false;
  const usd=n=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(n);
  function updateBudget() {
    const value=Number(budget.value); const cents=Math.round(value*100);
    const valid=Number.isFinite(value)&&value>=250&&budget.validity.valid;
    $('#deposit').textContent=valid?usd(Math.ceil(cents/2)/100):'—';
    $('#balance').textContent=valid?usd(Math.floor(cents/2)/100):'—';
    $$('.budget-presets button').forEach(b=>b.classList.toggle('active',Number(b.dataset.budget)===value));
    list.replaceChildren();
    plans.forEach(plan=>{
      const eligible=valid&&value>=plan.minimum;
      if(!eligible)selected.delete(plan.id);
      if(eligible&&!initialized)selected.add(plan.id);
      const label=document.createElement('label'); label.className='platform-row'+(eligible?'':' locked');
      const input=document.createElement('input');input.type='checkbox';input.disabled=!eligible;input.checked=eligible&&selected.has(plan.id);
      const name=document.createElement('span');name.textContent=plan.name;
      const amount=document.createElement('small');amount.textContent=eligible?'Available':'From '+usd(plan.minimum);
      input.addEventListener('change',()=>{input.checked?selected.add(plan.id):selected.delete(plan.id);submit.disabled=activeUser?.role!=='client'||!selected.size||!valid;});
      label.append(input,name,amount);list.append(label);
    });
    initialized=true;submit.disabled=activeUser?.role!=='client'||!valid||!selected.size;
  }
  budget.addEventListener('input',updateBudget);
  $$('.budget-presets button').forEach(button=>button.addEventListener('click',()=>{budget.value=button.dataset.budget;initialized=false;updateBudget();}));
  fetch('/api/plans').then(r=>{if(!r.ok)throw Error();return r.json();}).then(data=>{plans=data.platforms;budget.min=data.minimum;updateBudget();}).catch(()=>{list.textContent='Platform pricing is unavailable. Please refresh to try again.';});
  form.addEventListener('submit',async event=>{
    event.preventDefault();if(activeUser?.role!=='client'||!selected.size||!form.reportValidity())return;
    const status=$('.form-status',form);const data=Object.fromEntries(new FormData(form).entries());data.platforms=[...selected];
    submit.disabled=true;status.textContent='Sending your campaign request…';
    try {
      const response=await fetch('/api/contact',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
      if(response.status===401){location.assign('/login');return;}const result=await response.json();if(!response.ok)throw Error(result.error||'Could not send');
      status.textContent='Your campaign request is saved. Our team will contact you to confirm the scope and payment. No payment has been collected.';
      form.elements.message.value='';
    } catch(e){status.textContent=e.message||'Could not send. Try again.';}
    finally{updateBudget();}
  });
  fetch('/api/content').then(response => { if (!response.ok) throw new Error(); return response.json(); }).then(data => {
    if (Array.isArray(data.portfolio) && data.portfolio.length) {
      cmsProjects = data.portfolio.filter(item => item.published !== false);
      rebuildProjects();
    }
    if (Array.isArray(data.faq) && data.faq.length) {
      const items = data.faq.filter(item => item.published !== false);
      if (items.length) {
        const list = $('.faq-list'); list.replaceChildren();
        items.forEach(item => { const detail = document.createElement('details'); const summary = document.createElement('summary'); summary.append(document.createTextNode(item.title || 'Question')); const plus = document.createElement('span'); plus.textContent = '+'; summary.append(plus); const answer = document.createElement('p'); answer.textContent = item.body || ''; detail.append(summary,answer); list.append(detail); });
      }
    }
    if (Array.isArray(data.blog) && data.blog.length) {
      const items = data.blog.filter(item => item.published !== false);
      if (items.length) {
        const list = $('.journal-grid'); list.replaceChildren();
        items.forEach((item,index) => {
          const article = document.createElement('article'); const num = document.createElement('span'); num.className='journal-num'; num.textContent=String(index+1).padStart(2,'0')+' / '+(item.category || 'JOURNAL').toUpperCase();
          const art = document.createElement('div'); art.className='journal-art art-'+(['one','two','three'][index%3]); const artText=document.createElement('span'); artText.textContent=(item.category || 'THE JOURNAL').toUpperCase(); art.append(artText);
          const image=safeUrl(item.image); if(image){art.style.backgroundImage=`linear-gradient(0deg,#000a,transparent),url(${JSON.stringify(image)})`;art.style.backgroundSize='cover';art.style.backgroundPosition='center';art.style.color='#fff';}
          const meta=document.createElement('div');meta.className='journal-meta';meta.textContent=(item.category || 'PERSPECTIVE').toUpperCase(); const title=document.createElement('h3');title.textContent=item.title || 'Untitled'; const body=document.createElement('p');body.textContent=String(item.body || '').slice(0,180)+(String(item.body||'').length>180?'…':''); article.append(art,meta,title,body); articleButton(article,item); const url=safeUrl(item.url); if(url){const link=document.createElement('a');link.className='text-link';link.href=url;link.target='_blank';link.rel='noopener noreferrer';link.textContent='READ MORE';article.append(link);} list.append(article);
        });
        $('.journal .demo-note').textContent='';
      }
    }
  }).catch(() => {});
})();
