/* Guided walk-through adapted from the source intro.js and tour.js. */
(() => {
  function stepWithComment(fromColleague = false) {
    return ALLSTEPS.find(step => stepPub(step.code).some(comment => !fromColleague || !comment.mine));
  }

  function showCommentedStream(step) {
    if (step && currentStream !== step.stream.id) {
      currentStream = step.stream.id;
      setView("stream");
    }
  }

  function showCommentedStep() {
    const step = stepWithComment(true);
    if (!step) return;
    showCommentedStream(step);
    openDrawer(step.code);
    return true;
  }

  const steps = [
    [null, ".tabs", "Разделы сайта", "Sections", "Вкладки показывают доступные вам разделы и фазы работы.", "The tabs show the sections and phases you can access."],
    ["portfolio", "#v-portfolio .vcard", "Карточка потока", "Stream card", "Откройте поток из портфеля, чтобы увидеть его паспорт и шаги.", "Open a stream from the portfolio to see its profile and steps."],
    ["stream", "#streamPick", "Выбор потока", "Select a stream", "Выберите поток. Паспорт содержит ценность, результат и KPI.", "Select a stream. Its profile includes the value, outcome and KPIs."],
    ["stream", '#v-stream .profile [data-cmt-field]', "Комментарий к полю паспорта", "Comment on a profile field",
      "Кнопка рядом с полем открывает обсуждение именно этого поля. Например, можно уточнить триггер или предложить изменить KPI.",
      "The button next to a field opens its discussion. You can clarify the trigger or suggest a change to a KPI.", () => canComment("stream")],
    ["stream", "#hlSel", "Функции на шагах", "Functions on steps", "Выберите функцию, чтобы подсветить шаги, в которых она участвует.", "Select a function to highlight the steps it participates in."],
    ["stream", "#v-stream .step", "Шаг потока", "Stream step", "Откройте шаг, чтобы посмотреть его результат, роли и доступную вам историю.", "Open a step to see its outcome, roles and the history you can access."],
    ["stream", "#v-stream .cmt-step", "Проверка фактического процесса", "Review the current process",
      "Нажмите «Комментарий» у шага и опишите, как он выполняется сейчас. Укажите, кто участвует, что делает и где возникают трудности.",
      "Choose Comment next to a step and describe how it works today. Include who is involved, what they do, and where problems arise.", () => canComment("stream")],
    ["stream", "#v-stream .cmark", "Комментарии коллег", "Colleagues’ comments",
      "Метка у шага показывает, где есть новые комментарии. Откройте карточку, чтобы прочитать их и увидеть, какие уже учтены.",
      "A marker by a step shows where there are new comments. Open the step card to read them and see which have been addressed.",
      () => allowed("comments") && Boolean(stepWithComment()), () => showCommentedStream(stepWithComment())],
    ["stream", "#d-cmts [data-cmt-reply]", "Ответ коллеге", "Reply to a colleague",
      "Если шаг выполняется иначе, откройте комментарии в карточке шага и выберите «Не согласен — моя версия». Ответ появится рядом с исходным мнением.",
      "If a step works differently, open its comments and choose “Disagree — my version”. Your reply appears alongside the original comment.",
      () => canComment("stream") && Boolean(stepWithComment(true)), showCommentedStep],
    ["stream", "#cmtFab", "Комментарий к потоку или разделу", "Comment on a stream or section",
      "Откройте круглую кнопку и выберите, к чему относится комментарий. В форме показаны другие мнения по выбранному объекту.",
      "Open the round button and choose where your comment belongs. The form shows other comments on that item.", () => canComment("stream")],
    ["stream", "#v-stream .cmt-step", "Типы и статусы комментариев", "Comment types and statuses",
      "В форме выберите описание AS IS, предложение TO BE, зону ответственности или риск. Свой комментарий можно уточнить, пока он не отмечен «Учтено».",
      "Choose a current-state note, a future-state proposal, a responsibility issue, or a risk. You can revise your own comment until it is marked Addressed.",
      () => canComment("stream")],
    ["map", "#v-map", "Карта связей", "Relationship map", "Посмотрите передачи между доступными потоками.", "Explore handoffs between the streams you can access."],
    ["chain", "#v-chain", "Цепочка ценности", "Value chain", "Проследите порядок шагов от запуска до результата.", "Follow the steps from trigger to outcome."],
    ["bridge", "#v-bridge", "Мост AS IS → TO BE", "AS IS → TO BE bridge", "Выберите поток и просмотрите подготовленные изменения.", "Select a stream and review the planned changes."],
    ["plan", "#v-plan", "План перехода", "Transition plan", "Посмотрите сроки и статус действий по потокам.", "Review action dates and statuses by stream."],
    ["guide", "#v-guide", "Памятка по ролям", "Role guide", "Сверьте обязанности владельца, помощника и претендента.", "Compare the responsibilities of owners, helpers and claimants."],
    [null, "#sync", "Если пропала связь", "If the connection drops",
      "Проверьте индикатор связи в шапке. Оставайтесь в этой вкладке. После восстановления связи откройте «Ожидают отправки» и повторите неподтверждённое действие. При конфликте сравните черновик с актуальным состоянием перед новой правкой.",
      "Check the connection indicator in the header and keep this tab open. When you are back online, open Pending changes and retry the unconfirmed action. If there is a conflict, compare your draft with the current version before editing again."],
    [null, "#tourBtn", "Как снова открыть инструкцию", "Reopen the guide",
      "Кнопка «Инструкция» в шапке запускает эти шаги повторно.",
      "Use the Guide button in the header to start this walkthrough again."],
  ];
  const lang = (ru, en) => LANG === "en" ? en : ru;
  window.tourStart = () => {
    if (stepForm || nameEdit || openStep || document.querySelector("dialog[open]")) {
      toast(lang("Завершите редактирование или закройте карточку перед запуском инструкции.",
        "Finish editing or close the card before starting the guide."));
      return;
    }
    const list = steps.filter(([view, , , , , , test]) => (!view || canSeeTab(view)) && (!test || test()));
    const dialog = document.createElement("dialog");
    dialog.className = "intro-dlg";
    dialog.innerHTML = '<div><h2 id="tour-title"></h2><p></p><div class="acts"><button class="btn" type="button"></button><button class="btn primary" type="button"></button><button class="btn" type="button"></button></div></div>';
    dialog.setAttribute("aria-labelledby","tour-title");
    const [back, next, exit] = dialog.querySelectorAll("button");
    let index = 0, target, originalOutline = "", openedDrawer = false;
    const clearHighlight = () => { if (target) target.style.outline = originalOutline; };
    const highlight = () => {
      clearHighlight();
      if (openedDrawer) closeDrawer();
      const [view, selector, title, titleEn, body, bodyEn, , prepare] = list[index];
      if (view) setView(view);
      openedDrawer = prepare?.() === true;
      target = document.querySelector(selector);
      if (target && !target.hidden) {
        originalOutline = target.style.outline;
        target.style.outline = "3px solid var(--navy)";
        target.scrollIntoView({block:"nearest",inline:"nearest"});
      } else target = null;
      dialog.querySelector("h2").textContent = lang(title, titleEn);
      dialog.querySelector("p").textContent = lang(body, bodyEn);
      back.textContent = lang("Назад", "Back");
      back.disabled = index === 0;
      next.textContent = index + 1 === list.length ? lang("Готово", "Done") : lang("Далее", "Next");
      exit.textContent = lang("Закрыть", "Close");
      next.focus();
    };
    back.onclick = () => { index--; highlight(); };
    next.onclick = () => { if (++index < list.length) highlight(); else dialog.close(); };
    exit.onclick = () => dialog.close();
    dialog.onclose = () => {
      clearHighlight();
      if (openedDrawer) closeDrawer();
      dialog.remove();
      document.querySelector("#tourBtn")?.focus();
    };
    document.body.append(dialog);
    dialog.showModal();
    highlight();
  };
})();
