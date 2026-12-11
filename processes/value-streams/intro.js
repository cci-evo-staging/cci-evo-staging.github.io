/* Интро: несколько экранов о приложении — зачем оно, что делать, где писать, что значат метки и сообщения,
   что будет, если пропадёт связь (VPN, «не закрывайте страницу», «связь восстановилась»).
   Показывается само при первом входе (раньше экскурсии по сайту), потом — кнопкой «Инструкция».
   В конце — «Показать на сайте, где что» (tour.js) или «Начать работу».
   Подключается после основного скрипта и tour.js. */
'use strict';
(function(){
  const canAny = () => { try { return canCommentAny(); } catch(e){ return false; } };
  const nm = () => (me && me.display_name ? me.display_name.split(' ')[0] : '');
  const doneKey = () => 'vs-intro-done:' + ((me && me.id) || '');
  const store = (k, v) => { try { localStorage.setItem(k, v); } catch(e){} };
  const read = k => { try { return localStorage.getItem(k); } catch(e){ return null; } };
  const log = (a, extra) => { try { logEv('intro', Object.assign({a, slide: i + 1, of: list.length}, extra || {})); } catch(e){} };
  const ICON = () => { try { return CMT_ICON; } catch(e){ return ''; } };
  const count = () => { try { return {s: STREAMS.length, st: ALLSTEPS.length}; } catch(e){ return {s: 0, st: 0}; } };
  const sicon = (id, n) => { try { return sIcon(id, n); } catch(e){ return ''; } };

  // Экраны: h — заголовок, p — текст, fig — картинка-пример справа, when — кому показывать
  const SLIDES = [
    { k:'about',
      h:() => `Здравствуйте${nm() ? ', ' + nm() : ''}!`,
      p:() => { const c = count();
        return `<p>Это <b>«Потоки создания ценности»</b> — общая доска стратсессии №3 Coral Club.</p>
          <p>На сессии команды описали, как компания создаёт ценность для клиента и партнёра: ${c.s ? `<b>${c.s} потоков</b> и <b>${c.st} шагов</b>` : 'потоки и их шаги'}. У каждого шага — функции и их роли: кто <b>владелец</b>, кто <b>помогает</b>, кто <b>претендует</b> (идёт спор).</p>
          <p>Всё, что здесь есть, видят все участники. Изменения сохраняются в общей базе сразу.</p>`; },
      fig:() => { let ss = []; try { ss = STREAMS.slice(0, 4); } catch(e){}
        return `<div class="ix-cards">${ss.map(s => `<div class="ix-card" style="--c:${s.c || 'var(--navy)'}"><div class="ix-card-h">${sicon(s.id, 26)}<span class="cm-sc" style="--c:${s.c || 'var(--navy)'}">${esc(s.code)}</span></div><div class="ix-card-n">${esc(s.short || s.name)}</div><div class="ix-bar"><i></i><i></i><i class="o"></i><i></i><i class="d"></i><i></i></div></div>`).join('')}</div>
          <div class="ix-legend"><span><i class="o"></i>владелец назначен</span><span><i></i>без владельца</span><span><i class="d"></i>спор</span></div>`; } },

    { k:'task', when:canAny,
      h:'Ваша задача — описать, как есть (AS IS)',
      p:() => `<p>На сессии записали, <b>как должно быть</b>. Теперь важно сверить это с жизнью.</p>
        <ol class="ix-ol">
          <li>Пройдите по каждому потоку, шаг за шагом.</li>
          <li>Найдите шаги, где указана <b>ваша функция</b>, — их можно подсветить.</li>
          <li>Напишите к шагу, <b>как это происходит сегодня</b>: кто делает, как, где сбоит. Нет такого шага — так и напишите.</li>
          <li>Прочитайте комментарии коллег. Не согласны — ответьте своей версией.</li>
        </ol>
        <p class="ix-note">Сами шаги и роли вы не меняете — только комментируете.</p>`,
      fig:() => `<div class="ix-step"><div class="ix-step-h"><b>VS1.10</b> Утверждение плана продаж</div>
          <div class="ix-fns"><span class="own">Продажи</span><span>Финансы</span><span class="cl">Маркетинг</span></div>
          <div class="ix-btn">${ICON()} Комментарий</div></div>
        <div class="ix-arrow">↓</div>
        <div class="ix-cmt"><small>Ваш комментарий</small>«Сейчас план утверждает коммерческий директор в Excel, финансы видят его уже после запуска…»</div>` },

    { k:'where', when:canAny,
      h:'Где можно написать',
      p:() => `<ul class="ix-ul">
          <li><b>К шагу</b> — кнопка «Комментарий» у шага или в его карточке. Главное место для AS IS.</li>
          <li><b>К паспорту потока</b> — ценность, KPI, объект, получатель, триггер, результат: у каждого поля своя кнопка.</li>
          <li><b>К потоку или разделу целиком</b> — круглая кнопка в правом нижнем углу.</li>
          <li><b>Ответ коллеге</b> — «Не согласен — моя версия»: ваш текст встанет рядом с его мнением.</li>
        </ul>
        <p>У каждого комментария есть <b>тип</b>: <span class="ck ck-as_is">AS IS</span> как есть сейчас (главное), <span class="ck ck-to_be">TO BE</span> как должно быть, <span class="ck ck-zone">Зона</span> ответственности, <span class="ck ck-risk">Риск</span>.</p>
        <p class="ix-note">Опечатались? Свой комментарий можно исправить или удалить, пока администратор не отметил его «Учтено».</p>`,
      fig:() => `<div class="ix-mini"><div class="ix-row"><span class="ix-lbl">Триггер</span><span class="ix-fbtn">${ICON()}</span></div>
          <div class="ix-row"><span class="ix-lbl">Получатель</span><span class="ix-fbtn">${ICON()}</span></div></div>
        <div class="ix-reply"><div class="ix-q"><small>Ксения Хизова</small>Владелец шага — маркетинг</div>
          <div class="ix-btn ghost">Не согласен — моя версия</div></div>
        <div class="ix-fab">${ICON()}</div>` },

    { k:'marks',
      h:'Метки и сообщения',
      p:() => `<ul class="ix-ul">
          <li><span class="cbadge">${ICON()}3</span> на вкладке, карточке или шаге — там есть <b>новые комментарии</b>, которые администратор ещё не учёл.</li>
          <li><span class="ix-cmark multi">${ICON()} мнений 2</span> розовым — коллеги видят шаг <b>по-разному</b>. Загляните и выскажитесь.</li>
          <li><b>Внизу экрана</b> на пару секунд появляются короткие сообщения: «Комментарий отправлен», «Изменения сохранены».</li>
          <li><span class="cm-ok">Учтено</span> — администратор внёс комментарий в работу; менять его уже нельзя, можно написать новый.</li>
          <li><span class="ix-dot"></span> зелёная точка в шапке — связь с базой есть, всё сохраняется.</li>
        </ul>`,
      fig:() => `<div class="ix-tabs"><span>Портфель потоков</span><span class="on">Профиль потока <span class="cbadge">${ICON()}4</span></span><span>Карта связей</span></div>
        <div class="ix-step sm"><div class="ix-step-h"><b>VS7.1</b> Бренд-стратегия</div><span class="ix-cmark multi">${ICON()} мнений 2</span></div>
        <div class="ix-toast">Комментарий отправлен, его видят администратор и участники</div>` },

    { k:'vpn',
      h:'Если пропала связь',
      p:() => `<p>Иногда интернет-провайдер не пускает к базе данных, где хранятся шаги и комментарии: сайт открывается, а сохранить ничего нельзя.</p>
        <ol class="ix-ol">
          <li>Появится окно <b>«Дорогой друг, есть проблема со связью»</b> и красная полоса сверху.</li>
          <li><b>Включите VPN</b> и нажмите <b>«Да, подключил»</b> — мы проверим связь.</li>
          <li>Всё в порядке — увидите <b>«Связь в порядке»</b>, работайте дальше.</li>
          <li>Если не помогло — <b>«Извините, связь всё ещё не работает»</b>: мы уже передали ошибку администратору. Пожалуйста, подождите и пока не вносите данные — бережём ваше время. Можно попробовать другой сервер VPN.</li>
        </ol>`,
      fig:() => `<div class="ix-bar-red">Нет связи с базой данных… Включите VPN <span>Проверить связь</span></div>
        <div class="ix-dlg"><h4>Дорогой друг, есть проблема со связью</h4><p>Сайт открывается, а база данных — нет. <b>Пожалуйста, включите VPN.</b></p>
          <div class="ix-acts"><span class="p">Да, подключил</span><span>Позже</span></div></div>
        <div class="ix-dlg ok"><h4>Связь в порядке</h4><p>Всё работает, можно продолжать.</p></div>` },

    { k:'safe', when:canAny,
      h:'Ваш комментарий не потеряется',
      p:() => `<p>Если связь пропала в момент отправки, комментарий <b>сохраняется на вашем устройстве</b>.</p>
        <ul class="ix-ul">
          <li>Появится окно <b>«Потерялась связь с базой»</b>. Пожалуйста, <b>не закрывайте и не обновляйте страницу</b>.</li>
          <li>Каждые 10 секунд сайт сам проверяет связь — можно нажать «Проверить сейчас» или включить VPN.</li>
          <li>Как только связь вернётся, комментарий запишется в базу, и вы увидите <b>«Связь восстановилась ✓ — комментарий записан»</b> со временем записи.</li>
        </ul>
        <p class="ix-note">Даже если страницу всё-таки закрыли, комментарий уйдёт при следующем открытии сайта на этом же устройстве и в этом же браузере.</p>`,
      fig:() => `<div class="ix-dlg"><h4>Потерялась связь с базой</h4><p class="ix-saved"><b>Ваш комментарий не потерян.</b> Не закрывайте страницу, пока мы не запишем его в базу.</p>
          <p class="ix-small"><span class="net-spin sm"></span> Следующая проверка через 7 с</p></div>
        <div class="ix-arrow">↓</div>
        <div class="ix-dlg ok"><h4>Связь восстановилась ✓</h4><div class="ix-okline">✓ VS2.5 «Сейчас заказ подтверждает…»<small>записан в базу 18:31:43</small></div></div>` },

    { k:'go',
      h:'Готово — можно начинать',
      p:() => `<p>${canAny() ? 'Начните с потоков, где есть ваша функция. Пишите коротко и по делу: как есть, без «как должно быть».' : 'Пройдите по потокам и посмотрите, как команды распределили шаги и роли.'}</p>
        <p>Хотите — покажу прямо на сайте, где что нажимать. Это займёт минуту.</p>
        <p class="ix-note">Интро и экскурсия всегда открываются кнопкой <span class="ix-help">Инструкция</span> в шапке.</p>`,
      fig:() => `<div class="ix-final">${ICON()}<b>Спасибо!</b><span>Ваш взгляд «как есть» делает потоки точнее.</span></div>` }
  ];

  let list = [], i = -1, dlg;
  function dom(){
    if (dlg) return;
    dlg = document.createElement('dialog');
    dlg.className = 'intro-dlg'; dlg.id = 'introDlg'; dlg.setAttribute('aria-label', 'О приложении');
    document.body.appendChild(dlg);
    dlg.addEventListener('click', e => {
      const b = e.target.closest('[data-ix]'); if (!b) return;
      const a = b.dataset.ix;
      if (a === 'next') go(i + 1);
      else if (a === 'prev') go(i - 1);
      else if (a === 'dot') go(+b.dataset.n);
      else if (a === 'tour') finish('tour');
      else if (a === 'close') finish('done');
    });
    dlg.addEventListener('cancel', e => { e.preventDefault(); finish('skip'); });
    dlg.addEventListener('keydown', e => {
      if (e.target.closest('textarea,input')) return;
      if (e.key === 'ArrowRight') go(i + 1); else if (e.key === 'ArrowLeft') go(i - 1);
    });
  }
  function go(n){
    if (n < 0 || n >= list.length) return;
    i = n; const s = list[i], last = i === list.length - 1, v = f => typeof f === 'function' ? f() : f;
    dlg.innerHTML = `<div class="ix-in">
      <div class="ix-text">
        <div class="ix-top"><span class="ix-n">${i + 1} из ${list.length}</span><button type="button" class="ix-x" data-ix="close" aria-label="Закрыть">×</button></div>
        <h3>${v(s.h)}</h3>
        <div class="ix-body">${v(s.p)}</div>
        <div class="ix-dots" role="tablist">${list.map((x, k) => `<button type="button" data-ix="dot" data-n="${k}" class="${k === i ? 'on' : ''}" aria-label="Экран ${k + 1}"></button>`).join('')}</div>
        <div class="ix-acts">
          ${i > 0 ? '<button type="button" class="btn" data-ix="prev">Назад</button>' : ''}
          ${last ? `<button type="button" class="btn primary" data-ix="tour">Показать на сайте, где что</button><button type="button" class="btn" data-ix="close">Начать работу</button>`
                 : '<button type="button" class="btn primary" data-ix="next">Далее</button>'}
          ${!last ? '<button type="button" class="ix-skip" data-ix="tour">Сразу к экскурсии по сайту</button>' : ''}
        </div>
      </div>
      <div class="ix-fig" aria-hidden="true">${v(s.fig)}</div></div>`;
    const b = dlg.querySelector('.btn.primary'); if (b) setTimeout(() => b.focus(), 30);
    log('slide', {k: s.k});
  }
  function finish(how){
    if (i >= 0) log(how);
    i = -1; store(doneKey(), '1'); if (how !== 'tour') store('vs-tour-done:' + ((me && me.id) || ''), '1');
    if (dlg && dlg.open) dlg.close();
    if (how === 'tour' && window.tourStart) setTimeout(() => window.tourStart(), 150);
  }
  function start(){
    if (!me || document.body.classList.contains('locked')) return;
    dom();
    list = SLIDES.filter(s => !s.when || s.when());
    if (!dlg.open){ if (dlg.showModal) dlg.showModal(); else dlg.setAttribute('open', ''); }
    log('start'); go(0);
  }
  window.introStart = start;
  // первый вход: сначала интро (экскурсия — из последнего экрана). Интро уже видели — прежнее поведение экскурсии.
  const tourAuto = window.tourMaybeStart;
  window.tourMaybeStart = () => {
    try { if (!me || me.is_admin) return; } catch(e){ return; }
    if (read(doneKey())){ if (tourAuto) tourAuto(); return; }
    setTimeout(() => { if (i < 0 && !document.body.classList.contains('locked') && !document.querySelector('dialog[open]')) start(); }, 900);
  };
})();
