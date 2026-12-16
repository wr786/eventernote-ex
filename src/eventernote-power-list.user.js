// ==UserScript==
// @name         Eventernote EX
// @namespace    https://github.com/wr786/eventernote-power-list
// @version      0.18.17
// @description  Eventernote UI enhancements: personal calendars, annual recaps, milestone countdowns, planned-event itineraries, weighted followed-actor recommendations, milestone gradients, popularity cues, venue maps, and profile participation counts.
// @author       wr786
// @match        https://www.eventernote.com/*
// @icon         https://www.google.com/s2/favicons?sz=64&domain=eventernote.com
// @grant        GM_addStyle
// @license      MIT
// ==/UserScript==

(function () {
  "use strict";

  const STORAGE_KEY = "eventernote-power-list.settings.v2";
  const FOLLOWING_CACHE_KEY = "eventernote-lite-enhancer.following.v1";
  const DEFAULT_SETTINGS = {
    profileActorDisplayMode: "badges",
    theme: "transit",
    compactEnabled: true,
    popularityEnabled: true,
    warm: 10,
    hot: 50,
    veryHot: 100,
    followedActorHighlightEnabled: true,
    venueLinksEnabled: true,
    dateSearchLinksEnabled: true
  };

  const settings = loadSettings();
  let personalRecordRequest = null;
  const profileOriginalOrders = new Map();

  injectStyles();
  updateFollowingActorCache();
  applyEnhancements();
  console.info("[Eventernote EX] active");

  function loadSettings() {
    try {
      const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}");
      return {
        ...DEFAULT_SETTINGS,
        ...stored
      };
    } catch (_error) {
      return { ...DEFAULT_SETTINGS };
    }
  }

  function applyEnhancements() {
    applyThemePicker();

    const eventItems = getEventItems();
    eventItems.forEach((item) => {
      item.classList.add("enpl-event-row");
      applyPopularity(item);
      applyVenueLinks(item);
      applyDateSearchLinks(item);
    });
    applyFollowedActorEventSort(eventItems);
    applySameDaySchedule();
    applyFavoriteActorParticipationCounts();
    applyPersonalDashboard();
    applyFollowedActorHighlights();
  }

  function applyThemePicker() {
    if (!["original", "ticket", "transit", "pop", "analyzer"].includes(settings.theme)) settings.theme = "transit";
    document.body.classList.toggle("enpl-ticket-page", settings.theme !== "original");
    document.body.classList.toggle("enpl-compact-enabled", settings.compactEnabled && settings.theme !== "original");
    document.body.classList.toggle("enpl-transit-page", settings.theme === "transit");
    document.body.classList.toggle("enpl-pop-page", settings.theme === "pop");
    document.body.classList.toggle("enpl-analyzer-page", settings.theme === "analyzer");
    if (document.querySelector(".enpl-theme-picker")) return;
    const navbar = document.querySelector(".navbar .nav-collapse");
    if (!navbar) return;
    const controls = document.createElement("details");
    controls.className = "enpl-theme-picker";
    const trigger = document.createElement("summary");
    trigger.textContent = "外观";
    const label = document.createElement("label");
    label.append("页面风格");
    const picker = document.createElement("select");
    picker.setAttribute("aria-label", "Eventernote EX 外观");
    [["original", "原版（网站默认）"], ["ticket", "票务手册"], ["transit", "交通导视"], ["pop", "偶像 Pop"], ["analyzer", "行程清单"]].forEach(([value, name]) => {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = name;
      picker.append(option);
    });
    picker.value = settings.theme;
    const status = document.createElement("span");
    status.setAttribute("role", "status");
    picker.addEventListener("change", () => {
      settings.theme = picker.value;
      controls.open = false;
      applyThemePicker();
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
        status.textContent = "";
      } catch (_error) {
        status.textContent = "本次生效，无法保存偏好";
      }
    });
    label.append(picker);
    controls.append(trigger, label, status);
    navbar.append(controls);
  }

  function applyPopularity(item) {
    if (!settings.popularityEnabled) return;

    const count = parseNoteCount(item);
    const node = getNoteCountTextElement(item);
    if (!node || count === null) return;

    const level = getPopularityLevel(count);
    node.classList.add("enpl-note-count-highlight", `enpl-note-count-${level}`);
  }

  function applyVenueLinks(item) {
    if (!settings.venueLinksEnabled) return;

    const venueLink = getVenueLink(item);
    if (!venueLink) return;
    if (venueLink.parentElement && venueLink.parentElement.querySelector(".enpl-venue-link")) return;

    const venueName = textOf(venueLink);
    if (!venueName) return;

    const mapLink = document.createElement("a");
    mapLink.className = "enpl-venue-link";
    mapLink.href = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(venueName)}`;
    mapLink.target = "_blank";
    mapLink.rel = "noopener noreferrer";
    mapLink.title = `Google Maps: ${venueName}`;
    mapLink.textContent = "map";
    venueLink.insertAdjacentElement("afterend", mapLink);
  }

  function applyDateSearchLinks(item) {
    if (!settings.dateSearchLinksEnabled) return;

    const dateNode = item.querySelector(".date > p:first-child");
    if (!dateNode || dateNode.querySelector(".enpl-date-search-link")) return;

    const date = parseEventDate(textOf(dateNode));
    if (!date) return;

    const searchLink = document.createElement("a");
    searchLink.className = "enpl-date-search-link";
    searchLink.href = `/events/search?year=${date.year}&month=${date.month}&day=${date.day}`;
    searchLink.title = `查看 ${date.year}-${String(date.month).padStart(2, "0")}-${String(date.day).padStart(2, "0")} 的其他活动`;
    searchLink.textContent = "all";
    dateNode.append(" ", searchLink);
  }

  function applyFollowedActorEventSort(eventItems) {
    if (!/^\/events\/(?:search(?:\/|$)|month(?:\/|$))/.test(location.pathname) || !eventItems.length) return;

    const list = eventItems[0].parentElement;
    const following = getFollowingActorMap() || {};
    if (!list || eventItems.some((item) => item.parentElement !== list)) return;

    const originalNodes = Array.from(list.childNodes);
    const originalOrder = eventItems.slice();
    const eventSet = new Set(eventItems);
    const scores = new Map();
    const eventPaths = new Set(originalOrder.map(eventPath));
    const visited = new Set([location.href]);
    let nextUrl = nextPage(document, location.href);
    let pagesLoaded = 1;
    let sorted = false;
    let loading = false;
    originalOrder.forEach((item) => scores.set(item, scoreEvent(item)));

    const button = document.createElement("button");
    button.type = "button";
    button.className = "enpl-interest-sort-button";
    button.textContent = Object.keys(following).length ? "按关注推荐" : "关注推荐（先访问关注页）";
    button.title = "按关注艺人的参加回数加权排序，并加载后续搜索结果";
    button.setAttribute("aria-pressed", "false");
    button.disabled = !Object.keys(following).length;

    const more = document.createElement("button");
    more.type = "button";
    more.className = "enpl-interest-sort-button";
    more.textContent = "加载更多推荐";
    more.hidden = true;
    const status = document.createElement("span");
    status.setAttribute("role", "status");
    const controls = document.createElement("div");
    controls.className = "enpl-interest-sort-controls";
    controls.append(button, " ", more, " ", status);
    list.insertAdjacentElement("beforebegin", controls);

    function eventPath(item) {
      const link = item.querySelector("h4 a[href*='/events/'], a[href^='/events/']");
      return link ? getPathname(link.href) : "";
    }

    function scoreEvent(item) {
      const actors = new Set(Array.from(item.querySelectorAll(".actor > ul > li > a[href*='/actors/'], .actors > li > a[href*='/actors/']"), (actor) => getPathname(actor.href)));
      return Array.from(actors).reduce((total, pathname) => {
        if (!Object.prototype.hasOwnProperty.call(following, pathname)) return total;
        return total + (getParticipationCount(following[pathname]) ?? 1);
      }, 0);
    }

    function nextPage(root, base) {
      const link = root.querySelector(".pagination li.next:not(.disabled) a[href]");
      if (!link) return null;
      const url = new URL(link.getAttribute("href"), base);
      return url.origin === location.origin && /^\/events\//.test(url.pathname) ? url.href : null;
    }

    function render() {
      if (sorted) {
        const order = originalOrder.slice().sort((left, right) => scores.get(right) - scores.get(left));
        const fragment = document.createDocumentFragment();
        let eventIndex = 0;
        originalNodes.forEach((node) => fragment.append(eventSet.has(node) ? order[eventIndex++] : node));
        order.slice(eventIndex).forEach((item) => fragment.append(item));
        list.replaceChildren(fragment);
        applyFollowedActorHighlights();
      } else {
        list.replaceChildren(...originalNodes);
      }
      button.textContent = sorted ? "恢复原排序" : "按关注推荐";
      button.setAttribute("aria-pressed", String(sorted));
      more.hidden = !sorted || !nextUrl;
    }

    async function loadMore() {
      if (loading || !nextUrl) return;
      loading = true;
      button.disabled = true;
      more.disabled = true;
      try {
        // shortcut: fetch up to 10 pages per click; use another batch for larger searches.
        const pageLimit = pagesLoaded === 1 ? 9 : 10;
        for (let page = 0; page < pageLimit && nextUrl; page++) {
          if (visited.has(nextUrl)) {
            nextUrl = null;
            break;
          }
          status.textContent = `正在加载… 已有 ${originalOrder.length} 场`;
          const controller = new AbortController();
          const timeout = setTimeout(() => controller.abort(), 20000);
          let response;
          let html;
          try {
            response = await fetch(nextUrl, { credentials: "same-origin", signal: controller.signal });
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            html = await response.text();
          } finally {
            clearTimeout(timeout);
          }
          const pageDocument = new DOMParser().parseFromString(html, "text/html");
          const items = getEventItems(pageDocument);
          if (!items.length) throw new Error("No event results in the next page");
          items.forEach((item) => {
            const pathname = eventPath(item);
            if (!pathname || eventPaths.has(pathname)) return;
            eventPaths.add(pathname);
            const imported = document.importNode(item, true);
            scores.set(imported, scoreEvent(imported));
            originalOrder.push(imported);
            applyPopularity(imported);
            applyVenueLinks(imported);
            applyDateSearchLinks(imported);
          });
          visited.add(nextUrl);
          pagesLoaded++;
          nextUrl = nextPage(pageDocument, response.url);
          render();
        }
        status.textContent = `已推荐 ${originalOrder.length} 场 · ${pagesLoaded} 页${nextUrl ? " · 可继续加载" : " · 已加载到底"}`;
      } catch (error) {
        status.textContent = `已有 ${originalOrder.length} 场 · 加载失败，可点击加载更多重试`;
        console.warn("[Eventernote EX] recommendation loading failed", error);
      } finally {
        loading = false;
        button.disabled = false;
        more.disabled = false;
        more.hidden = !sorted || !nextUrl;
      }
    }

    button.addEventListener("click", async () => {
      sorted = !sorted;
      render();
      if (sorted && pagesLoaded === 1 && nextUrl) await loadMore();
      else status.textContent = sorted ? `已推荐 ${originalOrder.length} 场 · ${pagesLoaded} 页` : "";
    });
    more.addEventListener("click", loadMore);
  }

  function applySameDaySchedule() {
    const ownProfile = Array.from(document.querySelectorAll("a[href]")).find((link) => textOf(link) === "自分のページを確認");
    const pathname = location.pathname.replace(/\/$/, "");
    const ownPath = ownProfile ? getPathname(ownProfile.href).replace(/\/$/, "") : "";
    if (pathname !== "/users" && (!ownPath || pathname !== ownPath)) return;

    const heading = Array.from(document.querySelectorAll(".gb_subtitle")).find((node) => /参加予定イベント/.test(textOf(node)));
    const container = heading && heading.nextElementSibling;
    if (!container || !container.classList.contains("gb_event_list")) return;
    const eventItems = getEventItems(container);
    if (!ownPath) return;
    const list = eventItems[0]?.parentElement || container.querySelector("ul") || container.appendChild(document.createElement("ul"));
    if (eventItems.some((item) => item.parentElement !== list)) return;

    let controls = list.previousElementSibling;
    if (!controls || !controls.classList.contains("enpl-interest-sort-controls")) {
      controls = document.createElement("div");
      controls.className = "enpl-interest-sort-controls";
      list.insertAdjacentElement("beforebegin", controls);
    }
    controls.classList.add("enpl-schedule-controls");
    const button = document.createElement("button");
    button.type = "button";
    button.className = "enpl-interest-sort-button";
    button.textContent = "参加予定的行程";
    button.setAttribute("aria-pressed", "false");
    controls.append(button);
    const view = document.createElement("section");
    view.className = "enpl-schedule";
    view.setAttribute("aria-label", "我的参加予定行程");
    view.hidden = true;
    list.insertAdjacentElement("afterend", view);
    const toolbar = make("div", "enpl-schedule-controls enpl-schedule-toolbar", "");
    const monthPicker = make("select", "enpl-schedule-date-select", "");
    monthPicker.setAttribute("aria-label", "行程月份");
    const datePicker = make("select", "enpl-schedule-date-select", "");
    datePicker.setAttribute("aria-label", "行程日期");
    const load = make("button", "enpl-interest-sort-button", "加载完整予定");
    load.type = "button";
    const status = make("p", "enpl-schedule-note", "");
    status.setAttribute("role", "status");
    const days = make("div", "enpl-schedule-days", "");
    const more = make("button", "enpl-interest-sort-button", "");
    more.type = "button";
    more.hidden = true;
    toolbar.append(monthPicker, datePicker, load);
    view.append(toolbar, status, days, more, make("p", "enpl-schedule-note", "※ 按日本日期显示今天及之后的本人登记 · 间隔不含路程，终演以页面为准"));
    let active = false;
    let fullEvents = null;
    let loading = false;
    let dayLimit = 7;
    const collapsedDates = new Set();
    const venueColors = new Map();
    const routeColors = ["#3478cf", "#9264bd", "#d98832", "#cf638b", "#5370ad", "#bc714d", "#8b66a4", "#bc595e", "#5e8bba", "#a58038", "#7778ad", "#a95787"];

    function make(tag, className, text) {
      const node = document.createElement(tag);
      node.className = className;
      node.textContent = text;
      return node;
    }

    function refresh() {
      const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Tokyo" });
      const unique = new Map((fullEvents || Array.from(list.children).map(readScheduleEvent).filter(Boolean))
        .filter((event) => !event.date || event.date >= today).map((event) => [getPathname(event.href), event]));
      const events = Array.from(unique.values()).sort((left, right) => (left.date || "\uffff").localeCompare(right.date || "\uffff") || (left.start ?? 1440) - (right.start ?? 1440));
      const selectedMonth = monthPicker.value;
      const months = Array.from(new Set(events.map((event) => event.date.slice(0, 7) || "unknown")));
      monthPicker.replaceChildren(...months.map((month) => {
        const option = make("option", "", month === "unknown" ? "日期未定" : `${month.replace("-", " 年 ")} 月`);
        option.value = month;
        return option;
      }));
      if (!months.length) {
        const empty = make("option", "", "暂无予定");
        empty.value = "";
        monthPicker.append(empty);
      }
      monthPicker.value = months.includes(selectedMonth) ? selectedMonth : (months[0] || "");
      monthPicker.disabled = !months.length;
      const monthEvents = events.filter((event) => (event.date.slice(0, 7) || "unknown") === monthPicker.value);
      const selectedDate = datePicker.value;
      const dates = Array.from(new Set(monthEvents.map((event) => event.date || "unknown")));
      const allDates = make("option", "", "本月全部日期");
      allDates.value = "";
      datePicker.replaceChildren(allDates);
      dates.forEach((date) => {
        const option = make("option", "", date === "unknown" ? "日期未定" : date);
        option.value = date;
        datePicker.append(option);
      });
      datePicker.value = dates.includes(selectedDate) ? selectedDate : "";
      datePicker.disabled = !dates.length;
      const selectedDates = datePicker.value ? [datePicker.value] : dates;
      const shownDates = selectedDates.slice(0, dayLimit);
      const fragment = document.createDocumentFragment();
      if (!loading) status.textContent = `${fullEvents ? "完整予定" : "主页预览（尚未加载完整予定）"} · 共 ${events.length} 场 · 本月 ${monthEvents.length} 场 / ${dates.length} 天 · 显示 ${shownDates.length} 天`;
      if (!events.length) fragment.append(make("p", "enpl-schedule-note", fullEvents ? "今天及之后没有登记予定。" : "主页暂无未来予定，可点击「加载完整予定」继续查找。"));
      more.hidden = selectedDates.length <= dayLimit;
      more.textContent = `显示更多日期（还有 ${Math.max(0, selectedDates.length - dayLimit)} 天）`;
      let date;
      let previous;
      let group;
      const visibleEvents = monthEvents.filter((event) => shownDates.includes(event.date || "unknown"));
      visibleEvents.forEach((event) => {
        if (event.date !== date || !group) {
          date = event.date;
          previous = null;
          const day = make("details", "enpl-schedule-day", "");
          const key = event.date || "unknown";
          day.open = !collapsedDates.has(key);
          day.addEventListener("toggle", () => { if (day.open) collapsedDates.delete(key); else collapsedDates.add(key); });
          group = make("div", "enpl-schedule-day-body", "");
          const header = make("summary", "enpl-schedule-day-header", "");
          const label = date ? new Intl.DateTimeFormat("zh-CN", { month: "long", day: "numeric", weekday: "short", timeZone: "Asia/Tokyo" }).format(new Date(`${date}T12:00:00+09:00`)) : "日期未定";
          const heading = make("h3", "enpl-schedule-date", "");
          heading.setAttribute("aria-label", date ? `${date} · ${label}` : label);
          if (date) {
            const calendar = make("span", "enpl-schedule-calendar", "");
            calendar.setAttribute("aria-hidden", "true");
            calendar.append(make("small", "", `${Number(date.slice(5, 7))} 月`), make("strong", "", String(Number(date.slice(8)))));
            const caption = make("span", "enpl-schedule-date-caption", "");
            caption.append(make("span", "", new Intl.DateTimeFormat("zh-CN", { weekday: "long", timeZone: "Asia/Tokyo" }).format(new Date(`${date}T12:00:00+09:00`))), make("small", "", date));
            heading.append(calendar, caption);
          } else heading.textContent = label;
          header.append(heading, make("span", "enpl-schedule-day-count", `${visibleEvents.filter((entry) => entry.date === date).length} 场活动`));
          day.append(header, group);
          fragment.append(day);
        }
        if (previous && event.start !== null) {
          const gap = previous.end === null || previous.start === null || previous.end < previous.start ? null : event.start - previous.end;
          const overlapEnd = event.end !== null && event.end > event.start && gap !== null && gap < 0 ? Math.min(previous.end, event.end) : null;
          const label = gap === null ? "上一场终演时间未知或跨日，间隔待确认" : gap < 0
            ? overlapEnd === null ? `开演时上一场尚未结束（距终演 ${formatScheduleDuration(-gap)}）` : `与上一场重叠 ${formatScheduleDuration(overlapEnd - event.start)}`
            : `场次间隔 ${formatScheduleDuration(gap)}`;
          group.append(make("p", gap !== null && gap < 0 ? "enpl-schedule-gap enpl-schedule-overlap" : "enpl-schedule-gap", label));
        }
        const row = make("article", "enpl-schedule-row", "");
        const venueKey = event.venueHref ? getPathname(event.venueHref) : event.venue;
        // shortcut: reuse the palette after 12 venues; expand it if larger itineraries need more colors.
        if (venueKey && !venueColors.has(venueKey)) venueColors.set(venueKey, routeColors[venueColors.size % routeColors.length]);
        row.style.setProperty("--enpl-route", venueColors.get(venueKey) || "#999");
        const clock = make("div", "enpl-schedule-clock", "");
        clock.append(make("span", "enpl-schedule-time", formatScheduleTime(event.start)), make("span", "enpl-schedule-time-label", "开演"));
        row.append(clock);
        const details = make("div", "enpl-schedule-details", "");
        const title = make("a", "enpl-schedule-title", event.title);
        title.href = event.href;
        details.append(title);
        const venue = make(event.venueHref ? "a" : "span", "enpl-schedule-venue", event.venue || "场馆未定");
        if (event.venueHref) venue.href = event.venueHref;
        details.append(venue);
        details.append(make("p", "enpl-schedule-meta", `开场 ${formatScheduleTime(event.open)} · 终演 ${formatScheduleTime(event.end)}${event.start !== null && event.end !== null && event.end < event.start ? " · 跨日时间待确认" : ""}`));
        row.append(details);
        if (event.poster) {
          const poster = make("img", "enpl-schedule-poster", "");
          poster.src = event.poster;
          poster.alt = "";
          poster.loading = "lazy";
          poster.decoding = "async";
          row.append(poster);
        }
        group.append(row);
        previous = event;
      });
      days.replaceChildren(fragment);
    }

    button.addEventListener("click", () => {
      active = !active;
      if (active) refresh();
      list.classList.toggle("enpl-schedule-source-hidden", active);
      view.hidden = !active;
      button.textContent = active ? "返回参加予定列表" : "参加予定的行程";
      button.setAttribute("aria-pressed", String(active));
    });
    monthPicker.addEventListener("change", () => { dayLimit = 7; datePicker.value = ""; refresh(); });
    datePicker.addEventListener("change", () => { dayLimit = 7; refresh(); });
    more.addEventListener("click", () => { dayLimit += 7; refresh(); });
    load.addEventListener("click", async () => {
      if (loading) return;
      loading = true;
      load.disabled = true;
      view.setAttribute("aria-busy", "true");
      try {
        const result = await loadPersonalRecords(ownPath, (message) => { status.textContent = message; }, fullEvents !== null);
        fullEvents = result.records;
        load.textContent = "刷新完整予定";
        loading = false;
        refresh();
      } catch (error) {
        status.textContent = `读取未完成：${error.message}。${fullEvents ? "保留上次完整予定" : "保留主页预览"}，可重试。`;
      } finally {
        loading = false;
        load.disabled = false;
        view.removeAttribute("aria-busy");
      }
    });
    new MutationObserver(() => { if (active && !fullEvents) refresh(); }).observe(list, { childList: true });
  }

  function getOwnProfilePath() {
    const link = Array.from(document.querySelectorAll("a[href]")).find((node) => textOf(node) === "自分のページを確認");
    return link ? getPathname(link.href).replace(/\/$/, "") : "";
  }

  function loadPersonalRecords(ownPath, onProgress, refresh = false) {
    if (personalRecordRequest?.ownPath === ownPath && (!refresh || personalRecordRequest.pending)) {
      if (personalRecordRequest.pending) personalRecordRequest.listeners.add(onProgress);
      return personalRecordRequest.promise;
    }
    const listeners = new Set([onProgress]);
    const request = { ownPath, listeners, pending: true };
    personalRecordRequest = request;
    request.promise = (async () => {
      const events = new Map();
      const visited = new Set();
      let expectedCount = null;
      let rowsRead = 0;
      let url = new URL(`${ownPath}/events`, location.origin);
      try {
        while (url) {
          if (visited.has(url.href) || visited.size >= 100) throw new Error("分页重复或超过 100 页，未完成读取");
          visited.add(url.href);
          listeners.forEach((notify) => notify(`正在读取第 ${visited.size} 页 · 已读取 ${events.size} 场`));
          const controller = new AbortController();
          const timeout = setTimeout(() => controller.abort(), 20000);
          let response;
          let html;
          try {
            response = await fetch(url.href, { credentials: "same-origin", signal: controller.signal });
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            html = await response.text();
          } finally { clearTimeout(timeout); }
          if (new URL(response.url).origin !== location.origin || new URL(response.url).pathname.replace(/\/$/, "") !== `${ownPath}/events`) throw new Error("参加记录页面已跳转，请确认登录状态");
          const root = new DOMParser().parseFromString(html, "text/html");
          const title = Array.from(root.querySelectorAll(".gb_subtitle")).find((node) => /参加イベント一覧/.test(textOf(node)));
          if (!title) throw new Error("未找到参加记录，可能需要重新登录");
          const total = textOf(title).match(/\(([\d,]+)件\)/);
          if (expectedCount === null && total) expectedCount = Number(total[1].replace(/,/g, ""));
          const rawItems = getEventItems(root);
          const items = rawItems.map(readPersonalEvent).filter(Boolean);
          if (items.length !== rawItems.length) throw new Error("部分活动日期无法读取，未生成不完整统计");
          rowsRead += rawItems.length;
          if (!items.length && !/\(0件\)/.test(textOf(title))) throw new Error("参加记录格式已变化");
          items.forEach((event) => events.set(getPathname(event.href), event));
          const next = root.querySelector(".pagination li.next:not(.disabled) a[href]");
          url = next ? new URL(next.getAttribute("href"), response.url) : null;
          if (url && (url.origin !== location.origin || url.pathname.replace(/\/$/, "") !== `${ownPath}/events`)) throw new Error("分页链接不属于本人的参加记录");
        }
        if (expectedCount !== null && rowsRead !== expectedCount) throw new Error(`读取 ${rowsRead} 条，与页面总数 ${expectedCount} 不符，请重试`);
        return {
          records: Array.from(events.values()).sort((a, b) => a.date.localeCompare(b.date) || (a.start ?? 1440) - (b.start ?? 1440)),
          rowsRead, pages: visited.size,
          today: new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Tokyo" })
        };
      } catch (error) {
        if (personalRecordRequest === request) personalRecordRequest = null;
        throw error;
      } finally {
        request.pending = false;
        listeners.clear();
      }
    })();
    return request.promise;
  }

  function applyPersonalDashboard() {
    const ownPath = getOwnProfilePath();
    const pathname = location.pathname.replace(/\/$/, "");
    if (!ownPath || (pathname !== "/users" && pathname !== ownPath) || document.querySelector(".enpl-personal")) return;
    const heading = Array.from(document.querySelectorAll(".gb_subtitle")).find((node) => /参加予定イベント/.test(textOf(node)));
    if (!heading) return;
    const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Tokyo" });
    let month = today.slice(0, 7);
    let year = Number(today.slice(0, 4));
    let selectedDate = "";
    let complete = false;
    let busy = false;
    let records = getEventItems(heading.nextElementSibling).map(readPersonalEvent).filter(Boolean);
    const favorites = Array.from(document.querySelectorAll(".gb_actors_list li")).map((item) => {
      const actor = item.querySelector("a[href*='/actors/']");
      return actor ? { href: actor.href, name: textOf(actor.querySelector(".enpl-profile-name")) || Array.from(actor.childNodes).filter((node) => node.nodeType === 3).map((node) => node.textContent).join("").trim() } : null;
    }).filter(Boolean);
    function make(tag, className, text) {
      const element = document.createElement(tag);
      element.className = className;
      element.textContent = text;
      return element;
    }
    function button(text, action) {
      const element = make("button", "enpl-personal-button", text);
      element.type = "button";
      element.addEventListener("click", action);
      return element;
    }
    const panel = make("details", "enpl-personal", "");
    const summary = make("summary", "enpl-personal-summary", "我的现场 · 月历 / 年度回顾 / 里程碑");
    panel.setAttribute("aria-label", "我的现场");
    const top = make("div", "enpl-personal-top", "");
    const intro = make("div", "", "");
    intro.append(make("p", "enpl-personal-eyebrow", "MY LIVE JOURNAL"), make("h2", "", "我的现场"));
    const load = button("读取完整参加记录", loadRecords);
    top.append(intro, load);
    const status = make("p", "enpl-personal-note", "月历先显示主页列出的予定。读取完整记录后，可查看全年予定、年度回顾与里程碑预测；数据仅在本页使用。");
    status.setAttribute("role", "status");
    const tabs = make("div", "enpl-personal-tabs", "");
    const calendar = make("div", "", "");
    const recap = make("div", "", "");
    const milestones = make("div", "", "");
    const views = [calendar, recap, milestones];
    const labels = ["参加予定月历", "个人年度回顾", "里程碑倒计时"];
    const tabButtons = labels.map((label, index) => {
      const tab = button(label, () => {
        views.forEach((view, i) => { view.hidden = i !== index; tabButtons[i].setAttribute("aria-pressed", String(i === index)); });
      });
      tab.setAttribute("aria-pressed", String(index === 0));
      tabs.append(tab);
      views[index].hidden = index !== 0;
      return tab;
    });
    panel.append(summary, top, status, tabs, ...views);
    heading.insertAdjacentElement("beforebegin", panel);
    render();

    async function loadRecords() {
      if (busy) return;
      busy = true;
      load.disabled = true;
      try {
        const result = await loadPersonalRecords(ownPath, (message) => { status.textContent = message; }, complete);
        records = result.records;
        complete = true;
        status.textContent = `完整读取 ${result.rowsRead} 条 · 去重后 ${records.length} 场 · ${result.pages} 页。回顾按日本日期截至 ${today}，未来登记单列为予定；登记不代表实际到场。`;
        load.textContent = "刷新参加记录";
        render();
      } catch (error) {
        status.textContent = `读取未完成：${error.message}。${complete ? "保留上次完整结果。" : "仍使用主页预览，不生成年度统计。"}可点击重试。`;
      } finally {
        busy = false;
        load.disabled = false;
      }
    }

    function render() { renderCalendar(); renderRecap(); renderMilestones(); }

    function renderCalendar() {
      calendar.replaceChildren();
      const controls = make("div", "enpl-personal-controls", "");
      const picker = make("input", "", "");
      picker.type = "month";
      picker.value = month;
      picker.setAttribute("aria-label", "予定月历月份");
      picker.addEventListener("change", () => { if (/^\d{4}-\d{2}$/.test(picker.value)) { month = picker.value; selectedDate = ""; renderCalendar(); } });
      function shift(amount) {
        const date = new Date(Number(month.slice(0, 4)), Number(month.slice(5)) - 1 + amount, 1);
        month = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
        selectedDate = "";
        renderCalendar();
      }
      controls.append(button("上一月", () => shift(-1)), picker, button("下一月", () => shift(1)), button("本月", () => { month = today.slice(0, 7); selectedDate = ""; renderCalendar(); }));
      calendar.append(controls, make("p", "enpl-personal-note", complete ? "仅显示今天及之后的本人登记予定，点击日期查看场次。" : "主页予定预览 · 尚未读取的月份不能视为没有活动。"));
      const planned = records.filter((event) => event.date >= today && event.date.startsWith(month));
      const grid = make("div", "enpl-calendar-grid", "");
      ["一", "二", "三", "四", "五", "六", "日"].forEach((day) => grid.append(make("span", "enpl-calendar-weekday", day)));
      const first = new Date(Number(month.slice(0, 4)), Number(month.slice(5)) - 1, 1);
      for (let i = 0; i < (first.getDay() + 6) % 7; i++) grid.append(make("span", "", ""));
      const days = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
      for (let day = 1; day <= days; day++) {
        const date = `${month}-${String(day).padStart(2, "0")}`;
        const count = planned.filter((event) => event.date === date).length;
        const cell = button("", () => { selectedDate = selectedDate === date ? "" : date; renderCalendar(); });
        cell.className = `enpl-calendar-day${count ? " enpl-calendar-busy" : ""}${date === today ? " enpl-calendar-today" : ""}`;
        cell.setAttribute("aria-label", `${date}，${count} 场${complete ? "" : "（预览）"}`);
        cell.setAttribute("aria-pressed", String(selectedDate === date));
        cell.append(make("span", "", String(day)));
        if (count) cell.append(make("small", "", `${count} 场`));
        grid.append(cell);
      }
      calendar.append(grid);
      const events = planned.filter((event) => !selectedDate || event.date === selectedDate);
      calendar.append(make("h3", "", `${selectedDate || month} · ${events.length} 场${complete ? "予定" : "预览"}`));
      if (!events.length) calendar.append(make("p", "enpl-personal-note", complete ? "当前日期没有登记予定。" : "当前预览没有场次，可读取完整记录。"));
      events.forEach((event) => {
        const row = make("div", "enpl-personal-event", "");
        const link = make("a", "", event.title);
        link.href = event.href;
        row.append(make("span", "enpl-personal-note", `${event.date} · ${formatScheduleTime(event.start)}`), link, make("small", "enpl-personal-note", event.venue || "场馆未定"));
        calendar.append(row);
      });
    }

    function renderRecap() {
      recap.replaceChildren();
      if (!complete) { recap.append(make("p", "enpl-personal-empty", "读取完整参加记录，解锁你的年度现场回顾。")); return; }
      const picker = make("select", "", "");
      picker.setAttribute("aria-label", "年度回顾年份");
      const years = Array.from(new Set([Number(today.slice(0, 4)), ...records.map((event) => Number(event.date.slice(0, 4)))])).sort((a, b) => b - a);
      years.forEach((value) => { const option = make("option", "", `${value} 年`); option.value = value; picker.append(option); });
      picker.value = String(year);
      picker.addEventListener("change", () => { year = Number(picker.value); renderRecap(); });
      const events = records.filter((event) => event.date.startsWith(`${year}-`) && event.date <= today);
      const future = records.filter((event) => event.date.startsWith(`${year}-`) && event.date > today);
      const venues = new Set(events.filter((event) => event.venueHref).map((event) => getPathname(event.venueHref)));
      const stats = make("div", "enpl-personal-stats", "");
      [[events.length, "场登记"], [new Set(events.map((event) => event.date)).size, "个现场日"], [venues.size, "个场馆"], [future.length, "场未来予定"]].forEach(([value, label]) => {
        const tile = make("div", "", ""); tile.append(make("strong", "", String(value)), make("span", "", label)); stats.append(tile);
      });
      recap.append(picker, make("h3", "enpl-recap-title", `${year} · 你的现场足迹`), stats);
      const months = Array.from({ length: 12 }, (_, index) => events.filter((event) => Number(event.date.slice(5, 7)) === index + 1).length);
      const chart = make("div", "enpl-recap-months", "");
      months.forEach((count, index) => {
        const bar = make("div", "", "");
        const fill = make("span", "enpl-recap-bar", ""); fill.style.height = `${count ? 8 + count / Math.max(1, ...months) * 52 : 2}px`;
        bar.append(make("small", "", String(count)), fill, make("small", "", `${index + 1}月`)); chart.append(bar);
      });
      recap.append(chart);
      function ranking(title, entries) {
        const counts = new Map();
        entries.forEach((entry) => { const key = getPathname(entry.href); const found = counts.get(key); counts.set(key, { ...entry, count: (found ? found.count : 0) + 1 }); });
        const section = make("div", "enpl-recap-ranking", ""); section.append(make("h3", "", title));
        Array.from(counts.values()).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)).slice(0, 5).forEach((entry, index) => {
          const row = make("a", "", `${index + 1}. ${entry.name} · ${entry.count} 场`); row.href = entry.href; section.append(row);
        });
        if (!counts.size) section.append(make("p", "enpl-personal-note", "暂无记录"));
        return section;
      }
      const ranks = make("div", "enpl-recap-rankings", "");
      ranks.append(ranking("见得最多的艺人", events.flatMap((event) => event.actors)), ranking("最常去的场馆", events.filter((event) => event.venueHref).map((event) => ({ name: event.venue, href: event.venueHref }))));
      recap.append(ranks, make("p", "enpl-personal-note", `依据当前仍登记的活动，按活动日期截至 ${today}；今天的活动不判断是否已结束。艺人统计为出演场次，同场每位艺人只计一次。`));
    }

    function renderMilestones() {
      milestones.replaceChildren();
      if (!complete) { milestones.append(make("p", "enpl-personal-empty", "读取完整参加记录，看看下一次里程碑还有多远。")); return; }
      milestones.append(make("p", "enpl-personal-note", "只看关注艺人：从历史登记重算截至今天的出演场次，未来予定不计入已达成次数。预测以予定全部参加为前提，不代表已经达成。"));
      const cards = favorites.map((actor) => {
        const key = getPathname(actor.href);
        const appearances = records.filter((event) => event.actors.some((entry) => getPathname(entry.href) === key));
        const count = appearances.filter((event) => event.date <= today).length;
        const goal = nextParticipationGoal(count);
        const planned = appearances.filter((event) => event.date > today);
        return { ...actor, count, goal, remaining: goal - count, planned, target: planned[goal - count - 1] };
      }).sort((a, b) => a.remaining - b.remaining || b.count - a.count);
      if (!cards.length) milestones.append(make("p", "enpl-personal-empty", "关注艺人后，这里会显示下一目标。"));
      const grid = make("div", "enpl-milestone-grid", "");
      cards.forEach((actor) => {
        const card = make("article", "enpl-milestone-card", "");
        card.dataset.enplTier = getParticipationTier(actor.count);
        const link = make("a", "", actor.name); link.href = actor.href;
        const progress = make("progress", "", ""); progress.max = actor.goal; progress.value = actor.count;
        progress.setAttribute("aria-label", `${actor.name}：${actor.count} / ${actor.goal} 回`);
        card.append(link, make("strong", "", `还差 ${actor.remaining} 场`), make("small", "enpl-personal-note", `${actor.count} → ${actor.goal} 回`), progress);
        if (actor.target) {
          const target = make("a", "enpl-personal-note", `可能达成：${actor.target.date} · ${actor.target.title}`); target.href = actor.target.href; card.append(target);
        } else card.append(make("small", "enpl-personal-note", `已有 ${actor.planned.length} 场未来予定，还需 ${Math.max(0, actor.remaining - actor.planned.length)} 场`));
        grid.append(card);
      });
      milestones.append(grid);
    }
  }

  function readPersonalEvent(item) {
    const event = readScheduleEvent(item);
    if (!event || !event.date) return null;
    const actors = new Map();
    item.querySelectorAll(".actor a[href*='/actors/']").forEach((actor) => actors.set(getPathname(actor.href), { name: textOf(actor), href: new URL(actor.getAttribute("href"), location.origin).href }));
    return { ...event, href: new URL(item.querySelector("h4 a").getAttribute("href"), location.origin).href, actors: Array.from(actors.values()) };
  }

  function nextParticipationGoal(count) {
    return [10, 20, 30, 50, 100, 150, 200].find((goal) => goal > count) || (Math.floor(count / 50) + 1) * 50;
  }

  function readScheduleEvent(item) {
    const title = item.querySelector("h4 a[href*='/events/']");
    if (!title) return null;
    const date = parseEventDate(textOf(item.querySelector(".date > p:first-child")));
    const venue = item.querySelector(".place a[href*='/places/']");
    const times = textOf(item.querySelector(".event .place .s"));
    return {
      date: date ? `${date.year}-${String(date.month).padStart(2, "0")}-${String(date.day).padStart(2, "0")}` : "",
      title: textOf(title), href: title.href,
      poster: item.querySelector(".date img")?.getAttribute("src") || "",
      venue: textOf(venue), venueHref: venue ? venue.href : "",
      open: parseScheduleTime(times, "開場"),
      start: parseScheduleTime(times, "開演"),
      end: parseScheduleTime(times, "終演")
    };
  }

  function parseScheduleTime(text, label) {
    const match = text.match(new RegExp(`(?:^|\\s)${label}\\s+(\\d{1,2}):(\\d{2})(?=\\s|$)`));
    if (!match) return null;
    const hour = Number(match[1]);
    const minute = Number(match[2]);
    return hour < 24 && minute < 60 ? hour * 60 + minute : null;
  }

  function formatScheduleTime(minutes) {
    return minutes === null ? "未定" : `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
  }

  function formatScheduleDuration(minutes) {
    const hours = Math.floor(minutes / 60);
    return hours ? `${hours} 小时${minutes % 60 ? ` ${minutes % 60} 分钟` : ""}` : `${minutes} 分钟`;
  }

  function applyFollowedActorHighlights() {
    if (!settings.followedActorHighlightEnabled) return;

    const following = getFollowingActorMap();
    if (!following) return;

    getPageActorLinks().forEach((actor) => {
      const pathname = getPathname(actor.href);
      const actorClassName = following[pathname];
      if (!actorClassName) return;

      const parent = actor.parentElement;
      if (!parent) return;

      parent.classList.add("enpl-followed-actor");
      actor.classList.add("enpl-metal-chip");
      parent.dataset.enplTier = getParticipationTier(getParticipationCount(actorClassName) ?? 0);
    });
  }

  function applyFavoriteActorParticipationCounts() {
    if (!/^\/users(?:\/|$)/.test(location.pathname) || /\/(?:following|follower)\/?$/.test(location.pathname)) return;

    document.querySelectorAll(".gb_actors_list li, .gb_listview li").forEach((item) => {
      const actor = item.querySelector("a[href*='/actors/']");
      const count = getParticipationCount(item.className);
      if (actor && count !== null) {
        addParticipationCount(actor, count);
        if (item.parentElement.matches(".gb_actors_list")) {
          item.parentElement.classList.add("enpl-profile-actor-source");
          if (!actor.querySelector(".enpl-profile-name")) {
            const name = document.createElement("span");
            name.className = "enpl-profile-name";
            Array.from(actor.childNodes).filter((node) => node !== actor.querySelector(".enpl-participation-count")).forEach((node) => name.append(node));
            name.title = textOf(name);
            actor.prepend(name);
          }
          item.dataset.enplTier = getParticipationTier(count);
        }
      }
    });
    document.querySelectorAll(".enpl-profile-actor-source").forEach((list) => {
      if (list.previousElementSibling?.classList.contains("enpl-profile-mode")) return;
      const controls = document.createElement("div");
      controls.className = "enpl-profile-mode";
      const displayField = document.createElement("label");
      displayField.className = "enpl-profile-field";
      displayField.append("显示模式");
      const picker = document.createElement("select");
      picker.setAttribute("aria-label", "艺人参加回数显示模式");
      [["badges", "徽章模式"], ["compact", "紧凑徽章"], ["original", "原版模式"]].forEach(([value, name]) => {
        const option = document.createElement("option");
        option.value = value;
        option.textContent = name;
        picker.append(option);
      });
      picker.value = settings.profileActorDisplayMode;
      const status = document.createElement("span");
      status.setAttribute("role", "status");
      picker.addEventListener("change", () => {
        settings.profileActorDisplayMode = picker.value;
        applyProfileActorDisplayMode();
        try {
          localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
          status.textContent = "";
        } catch (_error) {
          status.textContent = "本次生效，无法保存偏好";
        }
      });
      displayField.append(picker);
      controls.append(displayField, status);
      const ownPath = getOwnProfilePath();
      const pathname = location.pathname.replace(/\/$/, "");
      if (ownPath && (pathname === "/users" || pathname === ownPath)) {
        profileOriginalOrders.set(list, Array.from(list.children));
        const scope = document.createElement("select");
        scope.setAttribute("aria-label", "艺人参加回数统计范围");
        [["all", "全部登记（含未来予定）"], ["today", "截至今天"]].forEach(([value, label]) => {
          const option = document.createElement("option");
          option.value = value;
          option.textContent = label;
          scope.append(option);
        });
        const progress = document.createElement("span");
        progress.setAttribute("role", "status");
        let generation = 0;
        scope.addEventListener("change", async () => {
          const current = ++generation;
          if (scope.value === "all") {
            delete list.dataset.enplCutoff;
            list.querySelectorAll("li").forEach((item) => { delete item.dataset.enplHistoricalCount; });
            list.append(...profileOriginalOrders.get(list));
            progress.textContent = "";
            applyProfileActorDisplayMode();
            return;
          }
          progress.textContent = "正在读取完整记录，暂时保留原回数…";
          try {
            const result = await loadPersonalRecords(ownPath, (message) => {
              if (current === generation) progress.textContent = `${message} · 暂时保留原回数`;
            });
            if (current !== generation) return;
            const counts = new Map();
            result.records.filter((event) => event.date <= result.today).forEach((event) => {
              event.actors.forEach((actor) => {
                const key = getPathname(actor.href);
                counts.set(key, (counts.get(key) || 0) + 1);
              });
            });
            list.dataset.enplCutoff = result.today;
            list.querySelectorAll("li").forEach((item) => {
              const actor = item.querySelector("a[href*='/actors/']");
              if (actor) item.dataset.enplHistoricalCount = counts.get(getPathname(actor.href)) || 0;
            });
            list.append(...profileOriginalOrders.get(list).slice().sort((a, b) =>
              Number(b.dataset.enplHistoricalCount || 0) - Number(a.dataset.enplHistoricalCount || 0)));
            progress.textContent = `日本日期截至 ${result.today} · 已去重，包含今日登记`;
            applyProfileActorDisplayMode();
          } catch (error) {
            if (current !== generation) return;
            scope.value = list.dataset.enplCutoff ? "today" : "all";
            progress.textContent = `读取失败：${error.message}。保留原统计，可重新选择重试。`;
          }
        });
        const scopeField = document.createElement("label");
        scopeField.className = "enpl-profile-field";
        scopeField.append("统计范围", scope);
        controls.append(scopeField, progress);
      }
      list.insertAdjacentElement("beforebegin", controls);
      const sidebar = list.closest(".span4.page");
      if (sidebar?.querySelector(".gb_users_side_profile")) sidebar.classList.add("enpl-profile-sidebar");
    });
    applyProfileActorDisplayMode();
  }

  function applyProfileActorDisplayMode() {
    const mode = ["badges", "compact", "original"].includes(settings.profileActorDisplayMode) ? settings.profileActorDisplayMode : "badges";
    const original = mode === "original";
    const compact = mode === "compact";
    document.querySelectorAll(".enpl-profile-actor-source").forEach((list) => {
      list.classList.toggle("enpl-profile-actors", mode === "badges");
      list.classList.toggle("enpl-profile-compact", compact);
      list.classList.toggle("enpl-profile-original", original);
      const counts = Array.from(list.querySelectorAll("li"), (item) => ({
        item, count: item.dataset.enplHistoricalCount !== undefined
          ? Number(item.dataset.enplHistoricalCount) : getParticipationCount(item.className)
      }));
      const maximum = Math.max(0, ...counts.map(({ count }) => count ?? 0));
      counts.forEach(({ item, count }) => {
        const badge = item.querySelector(".enpl-participation-count");
        if (badge && count !== null) {
          item.dataset.enplTier = getParticipationTier(count);
          item.style.setProperty("--enpl-count-share", `${maximum ? count / maximum * 100 : 0}%`);
          item.querySelector("a[href*='/actors/']")?.classList.toggle("enpl-metal-chip", compact);
          badge.classList.toggle("enpl-metal-chip", !original && !compact);
          badge.textContent = original ? `[${count}回]` : `${count}回`;
          badge.title = `参加回数：${count}回${list.dataset.enplCutoff ? `（日本日期截至 ${list.dataset.enplCutoff}，已去重）` : "（站内全部登记）"}`;
          badge.setAttribute("aria-label", badge.title);
        }
      });
      const controls = list.previousElementSibling;
      let note = controls?.querySelector(".enpl-profile-scale-note");
      if (controls && !note) {
        note = document.createElement("span");
        note.className = "enpl-profile-scale-note";
        note.textContent = "细条长度以本列表最高回数为基准";
        controls.append(note);
      }
      if (note) note.hidden = mode !== "badges";
      const picker = controls?.querySelector("select");
      if (picker) picker.value = mode;
    });
  }

  function getParticipationTier(count) {
    return [[200, "ruby"], [150, "diamond"], [100, "black-gold"], [50, "gold"], [20, "silver"], [10, "copper"], [5, "lavender"], [1, "sky-blue"], [0, "unseen"]]
      .find(([minimum]) => count >= minimum)[1];
  }

  function addParticipationCount(actor, count) {
    let badge = actor.querySelector(".enpl-participation-count");
    if (!badge) {
      badge = actor.nextElementSibling && actor.nextElementSibling.classList.contains("enpl-participation-count")
        ? actor.nextElementSibling
        : document.createElement("span");
      badge.className = "enpl-participation-count";
      actor.append(badge);
    }

    badge.textContent = `[${count}回]`;
    badge.title = `参加回数：${count}回`;
    badge.setAttribute("aria-label", `参加回数：${count}回`);
  }

  function updateFollowingActorCache() {
    if (!settings.followedActorHighlightEnabled || location.pathname !== "/users") return;

    const following = extractFollowingActorMap(document);
    if (following) saveFollowingActorCache(following);
  }

  function extractFollowingActorMap(root) {
    const list = root.querySelector(".gb_users_side_profile ~ .gb_subtitle + div > .gb_actors_list");
    if (!list) return null;

    const following = {};
    list.querySelectorAll("li > a[href*='/actors/']").forEach((actor) => {
      const pathname = getPathname(actor.href);
      if (pathname) following[pathname] = actor.parentElement ? actor.parentElement.className : "";
    });
    return following;
  }

  function loadFollowingActorCache() {
    try {
      const cache = JSON.parse(localStorage.getItem(FOLLOWING_CACHE_KEY) || "null");
      if (!cache || typeof cache !== "object" || typeof cache.actors !== "object") return null;
      return cache;
    } catch (_error) {
      return null;
    }
  }

  function saveFollowingActorCache(actors) {
    localStorage.setItem(FOLLOWING_CACHE_KEY, JSON.stringify({ updatedAt: Date.now(), actors }));
  }

  function getEventItems(root = document) {
    const containers = Array.from(root.querySelectorAll(".gb_event_list > ul > li, .gb_event_list > li, .event_list > li"));
    return containers.filter((item) => item.querySelector("a[href^='/events/'], a[href*='eventernote.com/events/']"));
  }

  function getVenueLink(item) {
    return item.querySelector(".place a[href^='/places/'], .place a[href*='eventernote.com/places/']");
  }

  function getPageActorLinks() {
    return Array.from(document.querySelectorAll(".actor > ul > li > a[href*='/actors/'], .actors > li > a[href*='/actors/']"));
  }

  function getPathname(href) {
    try {
      return new URL(href, location.origin).pathname;
    } catch (_error) {
      return "";
    }
  }

  function getFollowingActorMap() {
    const cache = loadFollowingActorCache();
    return cache ? cache.actors : null;
  }

  function getParticipationCount(className) {
    const match = String(className || "").match(/(?:^|\s)c(\d+)(?:\s|$)/);
    return match ? Number(match[1]) : null;
  }

  function textOf(node) {
    return (node ? node.textContent : "").replace(/\s+/g, " ").trim();
  }

  function parseEventDate(text) {
    const match = String(text || "").match(/\b(\d{4})-(\d{1,2})-(\d{1,2})\b/);
    if (!match) return null;

    return {
      year: Number(match[1]),
      month: Number(match[2]),
      day: Number(match[3])
    };
  }

  function parseNoteCount(item) {
    const node = item.querySelector(".note_count");
    if (!node) return null;

    const count = Number((node.textContent || "").replace(/[^\d]/g, ""));
    return Number.isFinite(count) ? count : null;
  }

  function getNoteCountTextElement(item) {
    return item.querySelector(".note_count [title='参加者数'], .note_count p") || item.querySelector(".note_count");
  }

  function getPopularityLevel(count) {
    if (count >= settings.veryHot) return "very-hot";
    if (count >= settings.hot) return "hot";
    if (count >= settings.warm) return "warm";
    return "quiet";
  }

  function injectStyles() {
    GM_addStyle(`
      @import url("https://fonts.googleapis.com/css2?family=Noto+Sans+JP:wght@400;500&display=swap");
      .enpl-compact-enabled .enpl-event-row {
        min-height: 0;
        padding-top: 8px;
        padding-bottom: 8px;
      }

      .enpl-compact-enabled .enpl-event-row .date img {
        display: none;
      }

      .enpl-compact-enabled .enpl-event-row .date {
        width: 105px;
      }

      .enpl-compact-enabled .enpl-event-row .event {
        margin-left: 112px;
      }

      .enpl-compact-enabled .gb_event_list h4 {
        margin: 0 0 4px;
        line-height: 1.35;
      }

      .enpl-compact-enabled .gb_event_list .place {
        margin: 1px 0;
      }

      .enpl-compact-enabled .gb_event_list .actor ul {
        margin-bottom: 0;
      }

      .enpl-note-count-highlight {
        font-weight: 700;
      }

      .enpl-note-count-quiet {
        color: inherit;
      }

      .enpl-note-count-warm {
        color: #d97706;
      }

      .enpl-note-count-hot {
        color: #dc2626;
      }

      .enpl-note-count-very-hot {
        color: #b91c1c;
        text-decoration: underline;
        text-decoration-thickness: 2px;
        text-underline-offset: 2px;
      }

      .enpl-metal-chip {
        border-radius: 9px;
        color: var(--enpl-metal-ink);
        background: var(--enpl-badge-finish, linear-gradient(120deg, var(--enpl-metal-start), var(--enpl-metal-end)));
        box-shadow: var(--enpl-badge-frame, inset 0 0 0 1px var(--enpl-metal-edge), inset 0 1px 0 rgba(255, 255, 255, .25));
        font-weight: 600;
        letter-spacing: .01em;
        line-height: 1.4;
      }
      .enpl-followed-actor > a { display: inline-flex; align-items: center; max-width: 100%; padding: 4px 9px; font-size: inherit; overflow-wrap: anywhere; text-decoration: none; }
      a.enpl-metal-chip { transition: filter 120ms ease-out, box-shadow 120ms ease-out; }
      a.enpl-metal-chip:hover { color: var(--enpl-metal-ink); text-decoration: none; }
      @media (hover: hover) {
        a.enpl-metal-chip:hover {
          filter: brightness(1.035);
          box-shadow: var(--enpl-badge-frame, inset 0 0 0 1px var(--enpl-metal-edge), inset 0 1px 0 rgba(255, 255, 255, .5)), 0 2px 5px rgba(30, 25, 25, .12);
        }
      }
      a.enpl-metal-chip:active { filter: brightness(.94); transition: none; }
      a.enpl-metal-chip:focus-visible { outline: 2px solid var(--enpl-metal-accent); outline-offset: 2px; }

      .enpl-interest-sort-controls {
        margin: 0 0 10px;
        text-align: right;
      }

      .enpl-interest-sort-button {
        padding: 5px 10px;
        border: 1px solid #c9a96b;
        border-radius: 999px;
        color: #78500a;
        background: #fff7d6;
        font: inherit;
        line-height: 1.4;
        cursor: pointer;
      }

      .enpl-interest-sort-button:hover:not(:disabled) {
        color: #fff0c2;
        background: #292318;
      }

      .enpl-interest-sort-button:disabled {
        cursor: not-allowed;
        opacity: .65;
      }

      .enpl-schedule-controls { display: flex; flex-wrap: wrap; justify-content: flex-end; align-items: center; gap: 8px; margin: 0 0 16px; }
      .enpl-schedule-controls .enpl-interest-sort-button, .enpl-schedule-date-select {
        box-sizing: border-box; width: auto; max-width: 100%; height: auto; min-height: 40px; margin: 0; padding: 7px 12px;
        border: 1px solid #d9d3c8; border-radius: 2px; color: #5d554c; background: #fffefb;
        font-size: 12px; line-height: 1.6; font-weight: 500;
      }
      .enpl-schedule-controls .enpl-interest-sort-button:hover:not(:disabled) { color: #9f4233; background: #faf5ee; border-color: #b9a99b; }
      .enpl-schedule-controls .enpl-interest-sort-button[aria-pressed="true"] { color: #fffefb; background: #4b463f; border-color: #4b463f; }
      .enpl-schedule-controls .enpl-interest-sort-button:active { filter: brightness(.9); }
      .enpl-schedule-controls :focus-visible { outline: 2px solid #a94736; outline-offset: 3px; }
      .enpl-schedule-source-hidden, .enpl-schedule-date-select[hidden], .enpl-schedule[hidden] { display: none !important; }
      .enpl-schedule { margin: 12px 0; color: #393630; }
      .enpl-schedule-note { margin: 0 4px 16px; color: #7c756a; font-size: 11px; line-height: 1.8; }
      .enpl-schedule-day { margin-bottom: 24px; padding: 0; border: 1px solid #ded7ca; border-top: 3px solid #ae4937; border-radius: 2px; background: #fffefb; }
      .enpl-schedule-toolbar { justify-content: flex-start; }
      .enpl-schedule > .enpl-interest-sort-button { margin: 0 4px 12px; }
      .enpl-schedule [hidden] { display: none !important; }
      .enpl-schedule-day > summary { cursor: pointer; list-style: none; }
      .enpl-schedule-day > summary::-webkit-details-marker { display: none; }
      .enpl-schedule-day > summary::after { content: "+"; color: #a94736; font-size: 20px; }
      .enpl-schedule-day[open] > summary::after { content: "−"; }
      .enpl-schedule-day > summary:focus-visible { outline: 2px solid #a94736; outline-offset: 2px; }
      .enpl-schedule-day:not([open]) { margin-bottom: 10px; border-top-width: 1px; }
      .enpl-schedule-day:not([open]) > summary { padding: 10px 16px; border-bottom: 0; }
      .enpl-schedule-day:not([open]) .enpl-schedule-calendar { display: flex; align-items: baseline; gap: 5px; }
      .enpl-schedule-day:not([open]) .enpl-schedule-calendar strong { font-size: 24px; }
      .enpl-schedule-day-count { margin-left: auto; }
      .enpl-schedule-day-header { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; padding: 16px 20px; border-bottom: 1px solid #ded7ca; background: #faf7f0; }
      .enpl-schedule-date { display: flex; align-items: center; gap: 16px; margin: 0; font-size: 15px; line-height: 1.5; font-weight: 500; }
      .enpl-schedule-calendar { display: grid; justify-items: center; gap: 1px; min-width: 44px; padding-right: 16px; border-right: 1px solid #ded7ca; }
      .enpl-schedule-calendar small { color: #8a7567; font-size: 10px; line-height: 1.5; letter-spacing: .08em; }
      .enpl-schedule-calendar strong { color: #a94736; font-size: 32px; line-height: 1.1; font-weight: 600; letter-spacing: -.04em; }
      .enpl-schedule-date-caption { display: grid; gap: 5px; }
      .enpl-schedule-date-caption > span { color: #4f473d; font-size: 14px; font-weight: 600; letter-spacing: .08em; }
      .enpl-schedule-date-caption > small { color: #8b8175; font-size: 10px; line-height: 1.5; }
      .enpl-schedule-day-count { padding: 4px 8px; border: 1px solid #cda598; border-radius: 1px; color: #a34a39; background: transparent; font-size: 11px; letter-spacing: .06em; white-space: nowrap; }
      .enpl-schedule-row { display: grid; grid-template-columns: 82px minmax(0, 1fr) auto; align-items: start; gap: 18px; padding: 20px; background: #fffefb; }
      .enpl-schedule-clock { align-self: stretch; display: flex; flex-direction: column; align-items: flex-start; gap: 7px; box-sizing: border-box; padding: 1px 14px 0 0; border-right: 1px dashed #d9cfc0; }
      .enpl-schedule-time { color: #a94736; font-size: 21px; line-height: 1.3; font-weight: 600; letter-spacing: -.05em; white-space: nowrap; }
      .enpl-schedule-time-label { color: #8b8175; font-size: 10px; line-height: 1.5; letter-spacing: .12em; }
      .enpl-schedule-details { min-width: 0; }
      .enpl-schedule-title, .enpl-schedule-venue { display: block; overflow-wrap: anywhere; }
      .enpl-schedule-title { color: #393630; font-size: 15px; line-height: 1.65; font-weight: 600; text-decoration: none; }
      .enpl-schedule-title:hover { color: #a94736; text-decoration: underline; text-underline-offset: 3px; }
      .enpl-schedule-title:focus-visible, .enpl-schedule-venue:focus-visible { outline: 2px solid #a94736; outline-offset: 3px; }
      .enpl-schedule-venue { margin-top: 9px; color: #776953; font-size: 12px; line-height: 1.7; }
      .enpl-schedule-venue:hover { color: #a94736; }
      .enpl-schedule-meta { margin: 6px 0 0; padding: 0; color: #8b8175; font-size: 11px; line-height: 1.7; font-variant-numeric: tabular-nums; }
      .enpl-schedule-poster { box-sizing: border-box; width: 52px; height: 66px; object-fit: contain; border: 1px solid #e6ded1; border-radius: 1px; background: #faf7f0; }
      .enpl-schedule-gap { display: flex; align-items: center; gap: 12px; margin: 0; padding: 6px 20px; color: #918779; font-size: 11px; line-height: 1.7; text-align: center; }
      .enpl-schedule-gap::before, .enpl-schedule-gap::after { content: ""; flex: 1; min-width: 8px; border-top: 1px dashed #ded5c7; }
      .enpl-schedule-overlap { color: #a94736; background: #fdf1e9; }
      .enpl-schedule-overlap::before, .enpl-schedule-overlap::after { border-color: #d8a291; }
      @media (hover: hover) { .enpl-schedule-row:hover { background: #fcfaf5; } }
      @media (prefers-contrast: more) {
        .enpl-schedule-day, .enpl-schedule-clock { border-color: #827565; }
        .enpl-schedule-meta, .enpl-schedule-note, .enpl-schedule-gap { color: #655b4d; }
      }
      @media (max-width: 600px) {
        .enpl-schedule-day-header { padding: 14px; }
        .enpl-schedule-row { grid-template-columns: 68px minmax(0, 1fr); gap: 14px; padding: 16px 14px; }
        .enpl-schedule-poster { display: none; }
        .enpl-schedule-time { font-size: 19px; }
        .enpl-schedule-clock { padding-right: 10px; }
        .enpl-schedule-gap { padding: 6px 14px; font-size: 10px; }
      }

      .enpl-participation-count {
        margin-left: .25em;
        font-variant-numeric: tabular-nums;
        white-space: nowrap;
      }

      .enpl-profile-sidebar > .gb_users_side_profile { margin: 0 14px; }
      .enpl-profile-sidebar > .gb_score_table { margin: 10px 14px; }
      .enpl-profile-sidebar > .gb_subtitle { margin: 16px 14px 8px; text-indent: 0; }
      .enpl-profile-sidebar > p.t { margin: 0 14px 10px; padding: 5px 0; }
      .enpl-profile-sidebar .gb_actors_list.enpl-profile-actors { width: auto; margin-left: 14px; margin-right: 14px; }
      @media (prefers-reduced-motion: reduce) { a.enpl-metal-chip { transition: none; } }
      .enpl-profile-mode { display: grid; gap: 8px; box-sizing: border-box; padding: 4px 14px; margin: 10px 0; color: #6e6e73; font-size: 12px; font-family: inherit; }
      .enpl-profile-field { display: grid; grid-template-columns: 4em minmax(0, 1fr); align-items: center; gap: 8px; margin: 0; font: inherit; white-space: nowrap; }
      .enpl-profile-mode > [role="status"]:empty { display: none; }
      .enpl-profile-mode > [role="status"] { min-width: 0; line-height: 1.5; overflow-wrap: anywhere; }
      .enpl-profile-mode select { box-sizing: border-box; width: 100%; min-width: 0; max-width: 100%; margin: 0; padding: 4px 8px; border: 1px solid #d8d8dc; border-radius: 8px; color: #3a3a3c; background: #f5f5f7; font: inherit; }
      .gb_actors_list.enpl-profile-actors {
        display: grid;
        gap: 0;
        padding: 5px 14px;
        border: 1px solid rgba(60, 60, 67, .12);
        border-radius: 18px;
        background: rgba(255, 255, 255, .92);
        box-shadow: 0 3px 16px rgba(35, 30, 30, .04), inset 0 1px 0 #fff;
        font-optical-sizing: auto;
      }
      .gb_actors_list.enpl-profile-actors > li {
        margin: 0;
        padding: 0;
        font-size: 14px !important;
        line-height: 1.5;
      }
      [data-enpl-tier="unseen"] {
        --enpl-metal-ink: #615b55; --enpl-metal-start: #fffdfa; --enpl-metal-end: #fffdfa; --enpl-metal-edge: #bdb5ad; --enpl-metal-accent: #71665d;
      }
      [data-enpl-tier="lavender"] {
        --enpl-metal-ink: #623d82; --enpl-metal-start: #eadbf8; --enpl-metal-end: #eadbf8; --enpl-metal-edge: #bc9dd5; --enpl-metal-accent: #724f95;
      }
      [data-enpl-tier="sky-blue"] {
        --enpl-metal-ink: #164d80; --enpl-metal-start: #d2e9fc; --enpl-metal-end: #d2e9fc; --enpl-metal-edge: #80b9e8; --enpl-metal-accent: #356fa4;
      }
      [data-enpl-tier="copper"] {
        --enpl-metal-ink: #572b19; --enpl-metal-start: #e9ae86, #ffe0bf 35%; --enpl-metal-end: #d38c65; --enpl-metal-edge: #b77553; --enpl-metal-accent: #92502f;
      }
      @media (prefers-color-scheme: dark) {
        [data-enpl-tier="unseen"] {
          --enpl-metal-ink: #c9c0b7; --enpl-metal-start: #23201e; --enpl-metal-end: #23201e; --enpl-metal-edge: #72675d;
        }
        [data-enpl-tier="lavender"] {
          --enpl-metal-ink: #dec0fa; --enpl-metal-start: #412d55; --enpl-metal-end: #412d55; --enpl-metal-edge: #8564a4;
        }
        [data-enpl-tier="sky-blue"] {
          --enpl-metal-ink: #b1dcff; --enpl-metal-start: #173d67; --enpl-metal-end: #173d67; --enpl-metal-edge: #4c83b2;
        }
        [data-enpl-tier="copper"] {
          --enpl-metal-ink: #f2ba94; --enpl-metal-start: #4e2a1e, #784733 35%; --enpl-metal-end: #392017; --enpl-metal-edge: #af7657;
        }
      }
      [data-enpl-tier="silver"] {
        --enpl-metal-ink: #3c4859; --enpl-metal-start: #d6e0ec, #ffffff 35%; --enpl-metal-end: #c1cbd9; --enpl-metal-edge: #a1adbd; --enpl-metal-accent: #7d8a9e;
      }
      [data-enpl-tier="gold"] {
        --enpl-metal-ink: #654610; --enpl-metal-start: #f0cf73, #fff3ba 35%; --enpl-metal-end: #e6bc57; --enpl-metal-edge: #c89a36; --enpl-metal-accent: #b78924;
      }
      [data-enpl-tier="copper"],
      [data-enpl-tier="silver"],
      [data-enpl-tier="gold"] {
        --enpl-badge-finish: linear-gradient(180deg, rgba(255, 255, 255, .2), transparent 55%, rgba(0, 0, 0, .04)), linear-gradient(112deg, transparent 18%, rgba(255, 255, 255, .34) 32%, rgba(255, 255, 255, .08) 41%, transparent 54%), linear-gradient(120deg, var(--enpl-metal-start), var(--enpl-metal-end));
      }
      [data-enpl-tier="black-gold"] {
        --enpl-metal-ink: #fff0c3; --enpl-metal-edge: #e9c66f; --enpl-metal-accent: #b98428;
        --enpl-badge-finish: linear-gradient(180deg, rgba(255, 232, 174, .2), transparent 34%), linear-gradient(125deg, #4d3820, #28201a 54%, #181413);
        --enpl-badge-frame: inset 0 1px 0 rgba(255, 238, 187, .88), inset 0 0 0 1px #d7b15d, inset 0 -1px 0 rgba(110, 66, 17, .75), 0 0 0 1px rgba(255, 218, 132, .65), 0 2px 10px rgba(143, 94, 21, .36);
      }
      [data-enpl-tier="diamond"] {
        --enpl-metal-ink: #f5f7ff; --enpl-metal-edge: #b8c9ff; --enpl-metal-accent: #6465ad;
        --enpl-badge-finish: radial-gradient(ellipse at 28% -10%, rgba(189, 211, 255, .72), transparent 45%), linear-gradient(132deg, rgba(169, 193, 255, .32), transparent 30%, rgba(8, 10, 44, .18) 56%, transparent 73%), linear-gradient(150deg, #4d64be, #33377e 56%, #181a4a);
        --enpl-badge-frame: inset 0 1px 0 rgba(232, 239, 255, .82), inset 0 0 0 1px #b3c0ff, 0 0 0 1px rgba(105, 121, 220, .92), 0 0 10px rgba(88, 106, 222, .4), 0 2px 5px rgba(37, 44, 101, .32);
      }
      [data-enpl-tier="ruby"] {
        --enpl-metal-ink: #fff6f8; --enpl-metal-edge: #ff9eb9; --enpl-metal-accent: #b3395c;
        --enpl-badge-finish: radial-gradient(ellipse at 50% -18%, rgba(255, 183, 202, .72), transparent 48%), linear-gradient(135deg, rgba(255, 131, 167, .25), transparent 32%, rgba(52, 6, 35, .34) 62%), linear-gradient(150deg, #b72b61, #781942 56%, #400c2d);
        --enpl-badge-frame: inset 0 1px 0 rgba(255, 222, 230, .85), inset 0 0 0 1px #ffa6bd, 0 0 0 1px #9a2d59, 0 0 13px rgba(213, 46, 109, .52), 0 3px 8px rgba(87, 12, 44, .42);
      }
      .gb_actors_list.enpl-profile-actors > li > a {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        min-height: 46px;
        padding: 0 2px;
        border: 0;
        border-radius: 0;
        color: #252528;
        background: transparent;
        font-size: 14px !important;
        font-weight: 500;
        line-height: 1.5;
        text-decoration: none;
      }
      .gb_actors_list.enpl-profile-actors > li > a { position: relative; padding-bottom: 5px; }
      .gb_actors_list.enpl-profile-actors > li > a::after {
        content: ""; position: absolute; left: 2px; right: 2px; bottom: 3px;
        height: 3px; border-radius: 2px;
        background: linear-gradient(to right, var(--enpl-metal-accent) 0 var(--enpl-count-share, 0%), #eeeeF1 var(--enpl-count-share, 0%) 100%);
      }
      .enpl-profile-scale-note { color: #77777f; font-size: 11px; line-height: 1.5; }
      .enpl-profile-scale-note[hidden] { display: none; }
      .gb_actors_list.enpl-profile-actors > li + li > a { border-top: 1px solid rgba(60, 60, 67, .09); }
      .enpl-profile-actors .enpl-profile-name,
      .enpl-profile-compact .enpl-profile-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .enpl-profile-actors .enpl-profile-name::before { content: ""; display: inline-block; width: 5px; height: 5px; margin-right: 8px; border-radius: 1px; background: var(--enpl-metal-accent); transform: rotate(45deg); vertical-align: 2px; }
      .enpl-profile-actors .enpl-participation-count {
        flex: none;
        min-width: 3.4em;
        margin: 0;
        padding: 4px 9px;
        font-size: 12px;
        text-align: center;
      }
      .gb_actors_list.enpl-profile-actors > li > a:hover { color: var(--enpl-metal-accent); background: #fafafa; }
      .gb_actors_list.enpl-profile-actors > li > a:active { background: #f2f2f4; }
      .gb_actors_list.enpl-profile-actors > li > a:focus-visible { outline: 2px solid var(--enpl-metal-accent); outline-offset: 1px; border-radius: 5px; }
      .gb_actors_list.enpl-profile-compact {
        display: flex; flex-wrap: wrap; align-items: flex-start; gap: 7px;
        box-sizing: border-box; width: 100%;
        padding: 12px 14px 16px; margin: 8px 0 0; list-style: none;
        font-optical-sizing: auto;
      }
      .gb_actors_list.enpl-profile-compact > li {
        flex: 0 1 auto; float: none; width: auto; min-width: 0; max-width: 100%;
        margin: 0; padding: 0; font-size: 13px !important; line-height: 1.5;
      }
      .gb_actors_list.enpl-profile-compact > li > a {
        display: flex; align-items: center; gap: 7px; box-sizing: border-box;
        max-width: 100%; min-height: 30px; padding: 5px 9px;
        color: var(--enpl-metal-ink) !important;
        font-size: 13px !important; font-weight: 500; line-height: 1.6; text-decoration: none;
      }
      .enpl-profile-compact .enpl-participation-count {
        flex: none; margin: 0; padding: 0 0 0 7px;
        border-left: 1px solid var(--enpl-metal-edge); font-size: inherit;
      }
      /* Keep Eventernote's tier colors visible under themed link colors. */
      .enpl-profile-original > li.s1 > a { color: #FFA64D; }
      .enpl-profile-original > li.s2 > a { color: #FF9326; }
      .enpl-profile-original > li.s3 > a { color: #FF4D4D; }
      .enpl-profile-original > li.s4 > a { color: #FF0000; }
      .enpl-profile-original > li.s5 > a { color: #D90000; }
      .enpl-profile-original > li.s6 > a { color: gold; }
      @media (prefers-contrast: more) {
        .gb_actors_list.enpl-profile-actors { border-color: #76767b; background: #fff; box-shadow: none; }
        .gb_actors_list.enpl-profile-actors > li + li > a { border-color: #76767b; }
      }

      .enpl-personal {
        margin: 0 0 24px;
        padding: 20px;
        border: 1px solid #f2d5c8;
        border-radius: 20px;
        color: #493d3d;
        background: linear-gradient(135deg, #fff9f2, #fff3f5 75%, #fff);
      }
      .enpl-personal:not([open]) { padding: 12px 16px; }
      .enpl-personal-summary { color: #873e32; font-size: 14px; font-weight: 600; line-height: 1.6; cursor: pointer; }
      .enpl-personal[open] > .enpl-personal-summary { margin-bottom: 16px; }
      .enpl-personal-summary:focus-visible { outline: 2px solid #bd564b; outline-offset: 4px; border-radius: 4px; }
      .enpl-personal [hidden] { display: none !important; }
      .enpl-personal h2 { margin: 0; color: #873e32; font-size: 24px; line-height: 1.4; }
      .enpl-personal h3 { margin: 18px 0 10px; font-size: 15px; line-height: 1.5; }
      .enpl-personal-top, .enpl-personal-controls, .enpl-personal-tabs { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
      .enpl-personal-top { justify-content: space-between; }
      .enpl-personal-eyebrow { margin: 0 0 3px; color: #aa6556; font-size: 10px; letter-spacing: .16em; }
      .enpl-personal-note { color: #796968; font-size: 12px; line-height: 1.65; }
      .enpl-personal > .enpl-personal-note { margin: 12px 0; }
      .enpl-personal-button {
        padding: 7px 12px; border: 1px solid #ecc8b9; border-radius: 12px;
        background: #fffaf6; color: #914b39; font: inherit; font-size: 12px; cursor: pointer;
      }
      .enpl-personal-button:hover { background: #ffe4d6; }
      .enpl-personal-button:focus-visible { outline: 2px solid #bd564b; outline-offset: 2px; }
      .enpl-personal-button:disabled { opacity: .6; cursor: wait; }
      .enpl-personal-tabs { margin-bottom: 16px; padding-bottom: 12px; border-bottom: 1px solid #f1dcd4; }
      .enpl-personal-tabs [aria-pressed="true"] { background: #a94442; color: white; border-color: #a94442; }
      .enpl-personal input[type="month"], .enpl-personal select { width: auto; max-width: 100%; margin: 0; border-radius: 10px; border-color: #e8cbbf; color: #744238; }
      .enpl-personal-controls { margin-bottom: 10px; }
      .enpl-calendar-grid { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 5px; }
      .enpl-calendar-weekday { padding: 5px 0; text-align: center; color: #997b73; font-size: 12px; }
      .enpl-calendar-day { display: flex; flex-direction: column; align-items: center; justify-content: center; min-height: 54px; padding: 4px; border-radius: 10px; border-color: transparent; color: #80716b; background: #fffaf8; }
      .enpl-calendar-day small { font-size: 10px; }
      .enpl-calendar-busy { color: #a13c36; background: linear-gradient(135deg, #ffe6d0, #ffbcae); font-weight: 600; }
      .enpl-calendar-today { border-color: #b74f42; }
      .enpl-calendar-day[aria-pressed="true"] { outline: 2px solid #a94442; outline-offset: 0; }
      .enpl-personal-event { display: grid; gap: 3px; padding: 10px 0; border-bottom: 1px solid #f0dfd7; }
      .enpl-personal-event > a { color: #8c443d; font-size: 13px; line-height: 1.6; }
      .enpl-personal-empty { padding: 30px 12px; text-align: center; color: #96726b; }
      .enpl-personal-stats { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; }
      .enpl-personal-stats > div { display: grid; padding: 12px 5px; text-align: center; border: 1px solid #f1d4c8; border-radius: 14px; background: #fffaf6; }
      .enpl-personal-stats strong { font-size: 27px; line-height: 1.5; color: #a94442; font-variant-numeric: tabular-nums; }
      .enpl-personal-stats span { color: #96726b; font-size: 11px; }
      .enpl-recap-months { display: grid; grid-template-columns: repeat(12, minmax(0, 1fr)); align-items: end; gap: 4px; margin: 22px 0 8px; }
      .enpl-recap-months > div { display: grid; justify-items: center; align-content: end; gap: 4px; font-size: 10px; color: #96726b; }
      .enpl-recap-bar { width: 75%; border-radius: 5px 5px 2px 2px; background: linear-gradient(#e89478, #ba4d51); }
      .enpl-recap-rankings { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; }
      .enpl-recap-ranking > a { display: block; padding: 7px 0; border-bottom: 1px solid #efdbd2; color: #8f5147; font-size: 12px; overflow-wrap: anywhere; }
      .enpl-milestone-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
      .enpl-milestone-card { display: grid; gap: 7px; padding: 14px; border: 1px solid var(--enpl-metal-edge, #edc7b3); border-radius: 14px; background: #fffaf7; }
      .enpl-milestone-card > a { color: var(--enpl-metal-accent, #8f5147); font-size: 12px; overflow-wrap: anywhere; line-height: 1.5; }
      .enpl-milestone-card > strong { color: var(--enpl-metal-accent, #a94442); font-size: 20px; line-height: 1.5; }
      .enpl-milestone-card progress { width: 100%; height: 7px; accent-color: var(--enpl-metal-accent, #d98463); }
      @media (max-width: 600px) {
        .enpl-personal { padding: 12px; }
        .enpl-personal-stats, .enpl-recap-rankings, .enpl-milestone-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
        .enpl-recap-rankings { grid-template-columns: minmax(0, 1fr); }
        .enpl-calendar-day { min-height: 44px; }
      }

      .enpl-venue-link {
        display: inline-block;
        margin-left: 5px;
        padding: 0 4px;
        border: 1px solid #ddd5cc;
        border-radius: 3px;
        color: #9a6a32;
        background: #fffaf2;
        font-size: 11px;
        line-height: 1.35;
        text-decoration: none;
        vertical-align: 1px;
      }

      .enpl-venue-link:hover {
        border-color: #e5a64a;
        color: #8a4f10;
        background: #fff3d8;
        text-decoration: none;
      }

      .enpl-date-search-link {
        display: inline-block;
        padding: 0 4px;
        border: 1px solid #ddd5cc;
        border-radius: 3px;
        color: #9a6a32;
        background: #fffaf2;
        font-size: 10px;
        font-weight: 600;
        line-height: 1.35;
        text-decoration: none;
        vertical-align: 1px;
      }

      .enpl-date-search-link:hover {
        border-color: #e5a64a;
        color: #8a4f10;
        background: #fff3d8;
        text-decoration: none;
      }


      body.enpl-ticket-page {
        --enpl-font-body: "Noto Sans JP", "Hiragino Sans", "Yu Gothic", "PingFang SC", sans-serif;
        --enpl-font-heading: var(--enpl-font-body);
        background: #faf8f3;
      }
      .enpl-ticket-page .navbar-inner { background: #302e2b; border-radius: 0; box-shadow: none; border-bottom: 2px solid #a94736; }
      .enpl-ticket-page .navbar .nav > li > a { color: #d4cec3; text-shadow: none; }
      .enpl-ticket-page .navbar .nav > li > a:hover { color: #fff9ef; }
      .enpl-ticket-page .navbar .nav > .active > a { border-bottom: 2px solid #d4816e; background: transparent; box-shadow: none; }
      .enpl-ticket-page .page {
        border-radius: 4px; background: #fffefb; box-shadow: inset 0 0 0 1px #e9e2d6;
      }
      .enpl-ticket-page .gb_subtitle {
        padding-bottom: 10px; border-bottom: 1px solid #ded6c8; color: #4b4135;
        font-size: 17px; font-weight: 400; line-height: 1.6; letter-spacing: .025em;
      }
      .enpl-ticket-page .gb_event_list .event h4 { line-height: 1.65; }
      .enpl-ticket-page .gb_event_list .event h4 a { color: #49443c; font-size: 14px; font-weight: 400; }
      .enpl-ticket-page .gb_event_list .event h4 a:hover { color: #a94736; text-underline-offset: 3px; }
      .enpl-ticket-page .gb_event_list > ul > li { border-bottom: 1px solid #e5ddcf; }
      .enpl-ticket-page .gb_event_list .place { color: #80776a; line-height: 1.65; }
      .enpl-ticket-page .gb_event_list .note_count p { border-radius: 3px; background: #f1ede5; box-shadow: inset 0 0 0 1px #e1d9cb; }
      .enpl-ticket-page .gb_users_side_profile { border-color: #e1d8ca; border-radius: 4px; }
      .enpl-ticket-page .gb_score_table { border-radius: 4px; background: #f8f4ec; background-image: none; box-shadow: inset 0 0 0 1px #e1d8ca; }
      .enpl-ticket-page .gb_score_table a { color: #8c5946; }
      .enpl-ticket-page .enpl-profile-mode { color: #807565; }
      .enpl-ticket-page .enpl-profile-mode select { border-color: #dcd2c2; border-radius: 3px; color: #5c5144; background: #fffdf7; }
      .enpl-ticket-page .enpl-profile-actors { border-color: #e2d8c9; border-radius: 5px; background: #fffefb; box-shadow: none; }
      .enpl-ticket-page .enpl-profile-actors > li + li > a { border-color: #eee5d8; }
      .enpl-ticket-page .enpl-personal { border-color: #ded2bf; border-radius: 5px; background: #fcf9f1; }
      .enpl-ticket-page .enpl-personal-summary { color: #8f4936; font-size: 14px; }
      .enpl-ticket-page .enpl-personal h2, .enpl-ticket-page .enpl-personal h3 { color: #594536; }
      .enpl-ticket-page .enpl-personal-eyebrow { color: #947762; }
      .enpl-ticket-page .enpl-personal-note { color: #8a7c69; }
      .enpl-ticket-page .enpl-personal-tabs { border-color: #e4d9c8; }
      .enpl-ticket-page .enpl-personal-button { border-color: #d9cbb7; border-radius: 3px; color: #775540; background: #fffdf6; }
      .enpl-ticket-page .enpl-personal-button:hover { background: #f3e9da; }
      .enpl-ticket-page .enpl-personal-tabs [aria-pressed="true"] { color: #fffaf1; background: #a34a36; border-color: #a34a36; }
      .enpl-ticket-page .enpl-personal-stats > div { border-color: #e4d7c3; border-radius: 4px; background: #fffdf7; }
      .enpl-ticket-page .enpl-personal-stats strong { color: #a34a36; }
      .enpl-ticket-page .enpl-milestone-card { border-radius: 5px; background: #fffdf7; }
      .enpl-ticket-page .enpl-personal :is(input[type="month"], select) { border-color: #d9cbb7; border-radius: 3px; color: #775540; background: #fffdf6; }
      @media (prefers-contrast: more) {
        .enpl-ticket-page .gb_subtitle { border-color: #93816a; }
        .enpl-ticket-page .gb_event_list .place, .enpl-ticket-page .enpl-personal-note { color: #625747; }
      }

      [class^="gb_ad_"], [class*=" gb_ad_"], ins.adsbygoogle,
      iframe[src*="//static.affiliate.rakuten.co.jp/"] { display: none !important; }
      .enpl-ticket-page .navbar-inner { border-bottom-width: 3px; }
      .enpl-ticket-page .navbar .nav > li > a { padding-left: 18px; padding-right: 18px; font-size: 14px; letter-spacing: .025em; }
      .enpl-ticket-page .page { border-radius: 0; box-shadow: none; font-size: 15px; line-height: 1.75; font-optical-sizing: auto; }
      .enpl-ticket-page .span8.page { background: #fffefb; }
      .enpl-ticket-page .span4.page { background: #f7f2e8; box-shadow: inset 1px 0 0 #dfd3c0; }
      .enpl-ticket-page .gb_subtitle { padding-top: 12px; padding-bottom: 12px; border-bottom: 2px solid #645747; font-size: 21px; letter-spacing: .035em; }
      .enpl-ticket-page .span4 .gb_subtitle { font-size: 18px; border-bottom: 1px solid #cebfaa; }
      .enpl-ticket-page .gb_event_list > ul > li { padding-top: 14px !important; padding-bottom: 14px !important; border-bottom: 1px dashed #d9cdbb; }
      .enpl-ticket-page .gb_event_list .event h4 { margin-bottom: 7px; line-height: 1.7; }
      .enpl-ticket-page .gb_event_list .event h4 a { font-size: 17px; }
      .enpl-ticket-page .gb_event_list .event .place { margin: 5px 0; color: #655c50; font-size: 14px; }
      .enpl-ticket-page .gb_event_list .event .place .s { font-size: inherit; }
      .enpl-ticket-page .gb_event_list .event .actor { margin-top: 10px; font-size: 14px; line-height: 1.75; }
      .enpl-ticket-page .gb_event_list .actor > ul { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 10px; margin: 0; padding: 0; list-style: none; }
      .enpl-ticket-page .gb_event_list .actor > ul > li { float: none; flex: 0 1 auto; max-width: 100%; margin: 0; padding: 0; line-height: 1.75; }
      .enpl-ticket-page .gb_event_list .actor > ul > li:first-child:not(:has(a)) { color: #817565; }
      .enpl-ticket-page .gb_event_list .actor > ul > li > a { display: block; padding: 3px 0; line-height: 1.75; overflow-wrap: anywhere; text-decoration: none; }
      .enpl-ticket-page .gb_event_list .actor > ul > li:not(.enpl-followed-actor) > a { color: #5d5043; }
      .enpl-ticket-page .gb_event_list .actor > ul > li:not(.enpl-followed-actor) > a:hover { color: #a94736; text-decoration: underline; text-underline-offset: 3px; }
      .enpl-ticket-page .gb_event_list .actor > ul > .enpl-followed-actor > a { padding: 3px 8px; }
      .enpl-ticket-page .gb_event_list .actor a:focus-visible { outline: 2px solid #a94736; outline-offset: 2px; }
      .enpl-ticket-page .gb_event_list .date > p:first-child { font-size: 13px; line-height: 1.7; }
      .enpl-ticket-page .gb_event_list .date img { border: 1px solid #e0d5c3; }
      .enpl-ticket-page .gb_event_list .note_count p { background: #fffaf1; box-shadow: inset 0 0 0 1px #d8c9b2; }
      .enpl-ticket-page .gb_users_side_profile { border: 0; background: transparent; box-shadow: none; }
      .enpl-ticket-page .gb_score_table { border-top: 1px solid #cebfaa; border-bottom: 1px solid #cebfaa; border-radius: 0; background: #fbf7ef; box-shadow: none; }
      .enpl-ticket-page .gb_score_table a { color: #a34a36; }
      .enpl-ticket-page .enpl-profile-mode { font-size: 14px; color: #655c50; }
      .enpl-ticket-page .enpl-profile-mode select { background: #fffdf8; border-color: #cfc0a9; font-size: 14px; }
      .enpl-ticket-page .gb_users_side_profile :is(p, h2), .enpl-ticket-page .gb_score_table dt { font-size: 14px; line-height: 1.7; }
      .enpl-ticket-page .enpl-personal-note { font-size: 14px; color: #655c50; }
      .enpl-ticket-page :is(.enpl-personal-button, .enpl-interest-sort-button, .enpl-schedule-date-select) { font-size: 14px; }
      .enpl-ticket-page .enpl-personal { border-radius: 0; border-color: #cdbda3; border-left: 3px solid #a94736; background: #f9f4e9; }
      .enpl-ticket-page .enpl-event-row {
        display: grid; grid-template-columns: 168px minmax(0, 1fr) 64px;
        gap: 16px; align-items: start; padding: 14px !important;
      }
      .enpl-ticket-page .enpl-event-row > :is(.date, .event, .note_count) { float: none; width: auto; min-width: 0; margin-left: 0; }
      .enpl-ticket-page .enpl-event-row > .date { grid-column: 1; }
      .enpl-ticket-page .enpl-event-row > .event { grid-column: 2; }
      .enpl-ticket-page .enpl-event-row > .note_count { grid-column: 3; align-self: start; justify-self: end; text-align: right; }
      .enpl-ticket-page .enpl-event-row > .date > p:first-child {
        margin: 0 0 9px; padding: 0; font-size: 16px; font-weight: 400;
        line-height: 1.7; font-variant-numeric: tabular-nums;
      }
      .enpl-ticket-page .enpl-event-row > .date > p + p { margin: 0; padding: 0; }
      .enpl-ticket-page .enpl-event-row > .date img { display: block; width: 110px; max-width: 100%; height: auto; box-sizing: border-box; }
      .enpl-ticket-page .enpl-event-row > .event h4 { margin-top: 0; }
      .enpl-ticket-page .enpl-event-row > .event h4 a { font-size: 18px; line-height: 1.65; }
      .enpl-ticket-page .gb_event_list .place .s > p:empty { display: none; }
      .enpl-ticket-page .enpl-event-row > .note_count { margin: 0; }
      .enpl-ticket-page .enpl-event-row > .note_count p { width: auto; margin: 0; padding: 6px; font-size: 24px; line-height: 1.5; }
      .enpl-ticket-page .enpl-event-row::before, .enpl-ticket-page .enpl-event-row::after { display: none; }
      .enpl-ticket-page .enpl-date-search-link { margin-left: 4px; font-size: 13px; font-weight: 400; }
      @media (max-width: 767px) {
        .enpl-ticket-page .enpl-event-row { grid-template-columns: 140px minmax(0, 1fr) 52px; gap: 12px; }
      }
      .enpl-ticket-page .enpl-profile-actors .enpl-participation-count { font-size: 14px; font-weight: 400; }
      .enpl-ticket-page :is(.enpl-profile-scale-note, .enpl-schedule-note, .enpl-schedule-meta, .enpl-schedule-gap) { font-size: 13px; line-height: 1.75; color: #6c6255; }
      .enpl-ticket-page :is(.enpl-schedule-calendar small, .enpl-schedule-time-label, .enpl-schedule-date-caption > small, .enpl-schedule-day-count) { font-size: 12px; letter-spacing: .025em; }
      .enpl-ticket-page .enpl-schedule-title { font-size: 17px; line-height: 1.7; }
      .enpl-ticket-page .enpl-schedule-venue { font-size: 14px; color: #655c50; }
      .enpl-ticket-page :is(.enpl-personal-event > a, .enpl-recap-ranking > a, .enpl-milestone-card > a) { font-size: 14px; line-height: 1.7; }
      .enpl-ticket-page :is(.enpl-calendar-weekday, .enpl-personal-stats span, .enpl-recap-months > div) { font-size: 13px; color: #756052; }
      .enpl-ticket-page .enpl-calendar-day small { font-size: 12px; }
      .enpl-ticket-page .enpl-personal-eyebrow { font-size: 12px; letter-spacing: .08em; }
      .enpl-ticket-page .enpl-venue-link { font-size: 12px; }
      .enpl-ticket-page .gb_event_list .event h4 a { line-height: 1.75; font-weight: 400; }
      .enpl-ticket-page :is(.enpl-profile-compact > li > a, .enpl-followed-actor > a) { font-weight: 400; }
      .enpl-ticket-page .gb_event_list .date > p:first-child { letter-spacing: .01em; }

      .enpl-ticket-page :is(h1, h2, h3, h4, strong, b, .enpl-personal-summary, .enpl-schedule-title, .enpl-schedule-time, .enpl-schedule-date-caption > span, .gb_event_list .note_count p, .enpl-participation-count) { font-weight: 400; }
      .enpl-ticket-page .enpl-personal-summary { color: #8c4533; font-size: 16px; letter-spacing: .02em; }
      .enpl-ticket-page, .enpl-ticket-page :is(.page, .navbar, footer, p, a, li, small, strong, b, label, td, th, dt, dd, input, select, textarea, button, h1, h2, h3, h4, h5, h6, summary) {
        font-family: var(--enpl-font-body); font-synthesis: none;
      }
      .enpl-ticket-page :is(h1, h2, h3, h4, h5, h6, .gb_subtitle, .gb_event_list .event h4 a, .enpl-schedule-title, .enpl-personal-summary),
      .enpl-ticket-page :is(h1, h2, h3, h4, h5, h6, .gb_subtitle) :is(a, span) {
        font-family: var(--enpl-font-heading);
        font-weight: 500; font-synthesis: none;
      }


      /* Itinerary nodes follow the visual rhythm of Japanese transit guides. */
      .enpl-ticket-page.enpl-transit-page .enpl-schedule { --enpl-route: #008cba; color: #333b43; }
      .enpl-ticket-page.enpl-transit-page .enpl-schedule-day { border: 0; border-bottom: 1px solid #ddd; border-radius: 0; background: #fff; overflow: hidden; }
      .enpl-ticket-page.enpl-transit-page .enpl-schedule-day-header { background: #f1f3f5; border-color: #e1e5e9; }
      .enpl-ticket-page.enpl-transit-page .enpl-schedule-calendar { border-color: #d7dce2; }
      .enpl-ticket-page.enpl-transit-page .enpl-schedule-calendar strong { color: #006aff; }
      .enpl-ticket-page.enpl-transit-page .enpl-schedule-date-caption > span { color: #333333; }
      .enpl-ticket-page.enpl-transit-page .enpl-schedule :is(.enpl-schedule-calendar small, .enpl-schedule-date-caption > small, .enpl-schedule-time-label, .enpl-schedule-meta) { color: #707070; }
      .enpl-ticket-page.enpl-transit-page .enpl-schedule-day-count { color: #006aff; border-color: #bed5ee; background: #fff; border-radius: 3px; letter-spacing: 0; }
      .enpl-ticket-page.enpl-transit-page .enpl-schedule-day-header::after { color: #006aff; }
      .enpl-ticket-page.enpl-transit-page .enpl-schedule-day-body { --enpl-axis: 100px; position: relative; }
      .enpl-ticket-page.enpl-transit-page .enpl-schedule-row { position: relative; grid-template-columns: 68px minmax(0, 1fr) auto; gap: 32px; padding: 16px 20px; background: #fff; }
      .enpl-ticket-page.enpl-transit-page .enpl-schedule-row::before { content: ""; position: absolute; left: calc(var(--enpl-axis) - 1.5px); top: 0; bottom: 0; width: 3px; background: var(--enpl-route); }
      .enpl-ticket-page.enpl-transit-page .enpl-schedule-row:first-child::before { top: 27px; }
      .enpl-ticket-page.enpl-transit-page .enpl-schedule-row:last-child::before { bottom: auto; height: 27px; }
      .enpl-ticket-page.enpl-transit-page .enpl-schedule-row:only-child::before { display: none; }
      .enpl-ticket-page.enpl-transit-page .enpl-schedule-row::after { content: ""; position: absolute; box-sizing: border-box; left: calc(var(--enpl-axis) - 7px); top: 21px; width: 14px; height: 14px; border: 2px solid var(--enpl-route); border-radius: 50%; background: #fff; }
      .enpl-ticket-page.enpl-transit-page .enpl-schedule-clock { border: 0; padding: 0; gap: 3px; }
      .enpl-ticket-page.enpl-transit-page .enpl-schedule-time { color: #333; font-size: 18px; letter-spacing: -.025em; font-variant-numeric: tabular-nums; }
      .enpl-ticket-page.enpl-transit-page .enpl-schedule .enpl-schedule-row .enpl-schedule-title { color: #333; font: 500 16px/1.5 var(--enpl-font-body); }
      .enpl-ticket-page.enpl-transit-page .enpl-schedule-title:hover { color: #0052cc; }
      .enpl-ticket-page.enpl-transit-page .enpl-schedule-venue { color: #3f4953; margin-top: 8px; }
      .enpl-ticket-page.enpl-transit-page .enpl-schedule-poster { border-color: #e2e6ea; background: #f7f8fa; }
      .enpl-ticket-page.enpl-transit-page .enpl-schedule-gap { position: relative; display: block; padding: 12px 20px 12px 120px; text-align: left; color: #596774; background: #fff; }
      .enpl-ticket-page.enpl-transit-page .enpl-schedule-gap::before { position: absolute; left: calc(var(--enpl-axis) - 1.5px); top: 0; bottom: 0; width: 0; min-width: 0; border: 0; border-left: 3px dotted #999; }
      .enpl-ticket-page.enpl-transit-page .enpl-schedule-gap::after { display: none; }
      .enpl-ticket-page.enpl-transit-page .enpl-schedule-overlap { color: #ad303c; background: #fff0f1; }
      .enpl-ticket-page.enpl-transit-page .enpl-schedule-overlap::before { border-color: #d55a67; }
      .enpl-ticket-page.enpl-transit-page .enpl-schedule-day-header:active { background: #e5ebf2; }
      .enpl-ticket-page.enpl-transit-page .enpl-schedule :focus-visible { outline-color: #006aff; }
      @media (max-width: 600px) {
        .enpl-ticket-page.enpl-transit-page .enpl-schedule-day-body { --enpl-axis: 80px; }
        .enpl-ticket-page.enpl-transit-page .enpl-schedule-row { grid-template-columns: 56px minmax(0, 1fr); gap: 26px; padding: 16px 12px; }
        .enpl-ticket-page.enpl-transit-page .enpl-schedule-gap { padding: 12px 12px 12px 94px; }
        .enpl-ticket-page.enpl-transit-page .enpl-schedule-time { font-size: 19px; }
      }


      /* Shared transit-guide surfaces; participation tiers keep their own colors. */
      body.enpl-ticket-page.enpl-transit-page {
        --enpl-font-heading: var(--enpl-font-body);
        --enpl-notice-fill: #356a73;
        --enpl-notice-border: #b7d2d8;
        background: #f3f4f6; color: #333333;
      }
      .enpl-ticket-page.enpl-transit-page a { color: #006aff; }
      .enpl-ticket-page.enpl-transit-page a:hover { color: #0052cc; }
      .enpl-ticket-page.enpl-transit-page .enpl-followed-actor > a { color: var(--enpl-metal-ink); }
      .enpl-ticket-page.enpl-transit-page .navbar-inner { background: #fff; border-bottom: 1px solid #dedede; }
      .enpl-ticket-page.enpl-transit-page .navbar .nav > li > a { color: #555555; }
      .enpl-ticket-page.enpl-transit-page .navbar .nav > li > a:hover { color: #006aff; background: #eef5ff; }
      .enpl-ticket-page.enpl-transit-page .navbar .nav > .active > a { color: #006aff; background: #eef5ff; border-color: #006aff; }
      .enpl-ticket-page.enpl-transit-page .navbar .notice { background-color: var(--enpl-notice-fill) !important; }
      .enpl-ticket-page.enpl-transit-page .arrow_box { background: var(--enpl-notice-fill); border-color: var(--enpl-notice-border); }
      .enpl-ticket-page.enpl-transit-page .arrow_box:after { border-right-color: var(--enpl-notice-fill); }
      .enpl-ticket-page.enpl-transit-page .arrow_box:before { border-right-color: var(--enpl-notice-border); }
      .enpl-ticket-page.enpl-transit-page .navbar .logo img { filter: brightness(.28) grayscale(1); }
      .enpl-ticket-page.enpl-transit-page a.btn { color: #333333; }
      .enpl-ticket-page.enpl-transit-page a:is(.btn-primary, .btn-info, .btn-success, .btn-danger, .btn-inverse) { color: #fff; }
      .enpl-ticket-page.enpl-transit-page :is(.span8.page, .span4.page) { background: #fff; box-shadow: none; }
      .enpl-ticket-page.enpl-transit-page .span4.page { background: #f7f9fb; box-shadow: inset 1px 0 0 #e1e7ec; }
      .enpl-ticket-page.enpl-transit-page .gb_subtitle { color: #333333; background: #fff; border: 0; border-bottom: 1px solid #ddd; padding: 10px 14px; text-indent: 0; font-size: 17px; font-weight: 500; letter-spacing: 0; }
      .enpl-ticket-page.enpl-transit-page .span4 .gb_subtitle { border: 0; border-left: 0; font-size: 17px; }
      .enpl-ticket-page.enpl-transit-page .gb_event_list > ul > li { border-bottom: 1px solid #e2e7ec; }
      .enpl-ticket-page.enpl-transit-page .gb_event_list > ul > li > .event h4 a { color: #333; font-weight: 500; font-size: 16px; line-height: 1.5; }
      .enpl-ticket-page.enpl-transit-page .gb_event_list .event .place { color: #555555; }
      .enpl-ticket-page.enpl-transit-page .gb_event_list .date img { border-color: #e0e5eb; background: #f7f8fa; }
      .enpl-ticket-page.enpl-transit-page .gb_event_list .actor > ul > li:first-child:not(:has(a)) { color: #687582; }
      .enpl-ticket-page.enpl-transit-page .gb_event_list .actor > ul > li:not(.enpl-followed-actor) > a { color: #555555; }
      .enpl-ticket-page.enpl-transit-page .gb_event_list .actor > ul > li:not(.enpl-followed-actor) > a:hover { color: #006aff; }
      .enpl-ticket-page.enpl-transit-page .gb_event_list > ul > li > .note_count p { background: #f0f5fb; box-shadow: inset 0 0 0 1px #d2dfef; }
      .enpl-ticket-page.enpl-transit-page .gb_score_table { background: #f1f4f8; border-color: #dbe2ea; }
      .enpl-ticket-page.enpl-transit-page .gb_score_table a { color: #006aff; }
      .enpl-ticket-page.enpl-transit-page .enpl-profile-mode { color: #566574; }
      .enpl-ticket-page.enpl-transit-page .enpl-profile-mode select { background: #fff; border-color: #cdd6e0; color: #344352; border-radius: 3px; }
      .enpl-ticket-page.enpl-transit-page .enpl-profile-actors { border-color: #dfe5ec; background: #fff; }
      .enpl-ticket-page.enpl-transit-page .enpl-profile-actors > li + li > a { border-color: #e8ecf1; }
      .enpl-ticket-page.enpl-transit-page .enpl-profile-actors > li > a:hover { background: #f3f7fc; }
      .enpl-ticket-page.enpl-transit-page :is(.enpl-profile-scale-note, .enpl-personal-note, .enpl-schedule-note) { color: #707070; }
      .enpl-ticket-page.enpl-transit-page .enpl-personal { background: #fff; border: 1px solid #dbe2ea; border-left: 1px solid #dbe2ea; border-radius: 3px; }
      .enpl-ticket-page.enpl-transit-page .enpl-personal-summary { color: #006aff; font-weight: 500; }
      .enpl-ticket-page.enpl-transit-page .enpl-personal :is(h2, h3) { color: #333333; }
      .enpl-ticket-page.enpl-transit-page .enpl-personal-eyebrow { color: #707070; }
      .enpl-ticket-page.enpl-transit-page .enpl-personal-tabs { border-color: #e0e6ed; }
      .enpl-ticket-page.enpl-transit-page :is(.enpl-personal-button, .enpl-interest-sort-button, .enpl-schedule-date-select),
      .enpl-ticket-page.enpl-transit-page .enpl-personal :is(input[type="month"], select) { color: #006aff; background: #fff; border: 1px solid #c6d5e8; border-radius: 3px; }
      .enpl-ticket-page.enpl-transit-page :is(.enpl-personal-button, .enpl-interest-sort-button):hover:not(:disabled) { color: #0052cc; background: #edf5ff; border-color: #8db5e9; }
      .enpl-ticket-page.enpl-transit-page .enpl-personal-tabs [aria-pressed="true"],
      .enpl-ticket-page.enpl-transit-page .enpl-schedule-controls .enpl-interest-sort-button[aria-pressed="true"] { color: #fff; background: #006aff; border-color: #006aff; }
      .enpl-ticket-page.enpl-transit-page .enpl-personal-stats > div { background: #f4f7fb; border-color: #dfe6ef; border-radius: 3px; }
      .enpl-ticket-page.enpl-transit-page .enpl-personal-stats strong { color: #006aff; }
      .enpl-ticket-page.enpl-transit-page :is(.enpl-calendar-weekday, .enpl-personal-stats span, .enpl-recap-months > div, .enpl-personal-empty) { color: #707070; }
      .enpl-ticket-page.enpl-transit-page .enpl-calendar-day { color: #526171; background: #f4f6f8; border-radius: 3px; }
      .enpl-ticket-page.enpl-transit-page .enpl-calendar-busy { color: #0754b5; background: #deedff; font-weight: 500; }
      .enpl-ticket-page.enpl-transit-page .enpl-calendar-today { border-color: #006aff; }
      .enpl-ticket-page.enpl-transit-page .enpl-calendar-day[aria-pressed="true"] { outline-color: #006aff; }
      .enpl-ticket-page.enpl-transit-page .enpl-recap-bar { background: #168ac5; }
      .enpl-ticket-page.enpl-transit-page :is(.enpl-personal-event, .enpl-recap-ranking > a) { border-color: #e0e6ed; }
      .enpl-ticket-page.enpl-transit-page :is(.enpl-personal-event > a, .enpl-recap-ranking > a) { color: #006aff; }
      .enpl-ticket-page.enpl-transit-page .enpl-milestone-card { background: #fff; }
      .enpl-ticket-page.enpl-transit-page :is(.enpl-date-search-link, .enpl-venue-link) { color: #006aff; background: #f4f8ff; border-color: #c8daf0; border-radius: 4px; }
      .enpl-ticket-page.enpl-transit-page :is(.enpl-date-search-link, .enpl-venue-link):hover { color: #0052cc; background: #deedff; border-color: #8db5e9; }
      .enpl-ticket-page.enpl-transit-page :focus-visible { outline-color: #006aff; }
      @media (hover: hover) { .enpl-ticket-page.enpl-transit-page .enpl-schedule-row:hover { background: #f8fbff; } }
      @media (prefers-contrast: more) {
        .enpl-ticket-page.enpl-transit-page :is(.gb_subtitle, .enpl-personal, .enpl-profile-actors) { border-color: #65788c; }
        .enpl-ticket-page.enpl-transit-page :is(.enpl-personal-note, .enpl-schedule-note, .gb_event_list .event .place) { color: #3e4c5b; }
      }


      .enpl-ticket-page.enpl-transit-page .gb_event_list > ul > li > .date { box-sizing: border-box; padding: 0; border-radius: 0; background: transparent; }
      .enpl-ticket-page.enpl-transit-page .gb_event_list > ul > li > .date > p:first-child { font-weight: 500; }
      .enpl-ticket-page.enpl-transit-page .gb_event_list > ul > li > .note_count p { color: #555; background: transparent; box-shadow: none; border-radius: 0; font-size: 20px; }
      .enpl-ticket-page.enpl-transit-page .gb_event_list > ul > li > .note_count .enpl-note-count-hot { color: #d04837; box-shadow: none; }
      .enpl-ticket-page.enpl-transit-page .gb_event_list > ul > li > .note_count .enpl-note-count-very-hot { color: #be263a; box-shadow: none; }
      .enpl-ticket-page.enpl-transit-page .gb_score_table { background: #f5f5f5; border-color: #e1e1e1; }
      .enpl-ticket-page.enpl-transit-page .enpl-personal-summary { color: #333; }
      .enpl-ticket-page.enpl-transit-page .enpl-personal { border: 0; border-bottom: 1px solid #ddd; background: #fff; }
      .enpl-ticket-page.enpl-transit-page .enpl-schedule-day-header { background: #fff; }
      .enpl-ticket-page.enpl-transit-page .enpl-schedule-title { font-size: 18px; }
      .enpl-ticket-page.enpl-transit-page :is(.enpl-schedule-day-count, .enpl-date-search-link, .enpl-venue-link) { border: 0; border-radius: 0; background: transparent; padding: 0 3px; }
      .enpl-ticket-page.enpl-transit-page .page table { border-color: #ddd; }
      .enpl-ticket-page.enpl-transit-page .page table th { background: #f3f3f3; color: #555; }
      .enpl-ticket-page.enpl-transit-page .navbar .search_box input[type="text"] { border-radius: 8px; background: #f4f4f4; border-color: #ddd; box-shadow: none; }

      .enpl-ticket-page.enpl-transit-page .gb_event_list > ul > li:has(> .date):has(> .event) { padding: 12px 14px !important; gap: 14px; }
      .enpl-ticket-page.enpl-transit-page .gb_event_list .event .place { margin: 3px 0; font-size: 13px; line-height: 1.6; }
      .enpl-ticket-page.enpl-transit-page .gb_event_list .event .actor { margin-top: 6px; font-size: 13px; line-height: 1.6; }
      .enpl-ticket-page.enpl-transit-page .gb_event_list .actor > ul { gap: 2px 8px; }
      .enpl-ticket-page.enpl-transit-page .gb_event_list > ul > li > .date > p:first-child { font-size: 14px; margin-bottom: 6px; }
      .enpl-ticket-page.enpl-transit-page .enpl-schedule-day-header { padding: 10px 16px; border-bottom: 1px solid #ddd; }
      .enpl-ticket-page.enpl-transit-page .enpl-schedule-calendar { display: flex; align-items: baseline; gap: 5px; border: 0; padding: 0; }
      .enpl-ticket-page.enpl-transit-page .enpl-schedule-calendar strong { color: #333; font-size: 20px; }
      .enpl-ticket-page.enpl-transit-page .enpl-schedule-date { gap: 12px; }
      .enpl-ticket-page.enpl-transit-page .enpl-schedule-date-caption { display: flex; align-items: baseline; gap: 8px; }
      .enpl-ticket-page.enpl-transit-page .enpl-schedule-venue { margin-top: 5px; font-size: 13px; }
      .enpl-ticket-page.enpl-transit-page .enpl-schedule-meta { margin-top: 3px; font-size: 12px; }
      .enpl-ticket-page.enpl-transit-page .enpl-schedule-time-label { font-size: 11px; }
      .enpl-ticket-page.enpl-transit-page .enpl-profile-mode { font-size: 13px; }
      .enpl-ticket-page.enpl-transit-page .enpl-profile-mode select { font-size: 13px; }

      .enpl-ticket-page.enpl-transit-page .gb_subtitle { background: #f0f5f9; border-bottom-color: #dae4ec; }
      .enpl-ticket-page.enpl-transit-page .span4 .gb_subtitle { background: #eef2f7; color: #4b5d75; }
      .enpl-ticket-page.enpl-transit-page .enpl-personal { background: #f3f5f8; border-bottom-color: #dce2eb; }
      .enpl-ticket-page.enpl-transit-page .enpl-personal-summary { color: #4b5d75; }
      .enpl-ticket-page.enpl-transit-page .gb_score_table { background: #edf3fa; border-color: #d9e3ef; }
      .enpl-ticket-page.enpl-transit-page .enpl-schedule-day-header { background: #f0f5f9; }
      .enpl-ticket-page.enpl-transit-page .enpl-schedule-row .enpl-schedule-venue { color: var(--enpl-route); }
      .enpl-ticket-page.enpl-transit-page .enpl-calendar-busy { background: #e6edf9; color: #3868aa; }
      .enpl-ticket-page.enpl-transit-page .enpl-calendar-today { border-color: #e1a849; }
      .enpl-ticket-page.enpl-transit-page .enpl-recap-bar { background: linear-gradient(#8b83c3, #4487cb); }

      .navbar .enpl-theme-picker { position: absolute; top: 5px; right: 130px; z-index: 10; color: #ddd8ce; font: 13px/1.5 "Noto Sans JP", sans-serif; }
      .navbar .enpl-theme-picker summary { box-sizing: border-box; display: flex; align-items: center; justify-content: center; gap: 8px; min-height: 36px; padding: 7px 12px; border-radius: 5px; cursor: pointer; list-style: none; }
      .navbar .enpl-theme-picker summary::-webkit-details-marker { display: none; }
      .navbar .enpl-theme-picker summary::after { content: ""; width: 5px; height: 5px; border-right: 1px solid currentColor; border-bottom: 1px solid currentColor; transform: rotate(45deg); margin-top: -3px; }
      .navbar .enpl-theme-picker summary:hover, .navbar .enpl-theme-picker[open] summary { background: rgba(127, 127, 127, .12); }
      .enpl-transit-page .navbar .enpl-theme-picker { color: #465767; }
      .navbar .enpl-theme-picker label { position: absolute; top: 44px; right: 0; display: grid; gap: 10px; box-sizing: border-box; width: 196px; margin: 0; padding: 16px; border: 1px solid #dce1e7; border-radius: 8px; color: #596675; background: #fff; box-shadow: 0 8px 24px rgba(25, 39, 55, .12); font: inherit; }
      .navbar .enpl-theme-picker select { box-sizing: border-box; width: 100%; height: 36px; margin: 0; padding: 6px 8px; border: 1px solid #cbd5e1; border-radius: 5px; color: #344352; background: #f7f9fc; font: inherit; }
      .navbar .enpl-theme-picker :focus-visible { outline: 2px solid #168ac5; outline-offset: 2px; }
      .navbar .enpl-theme-picker [role="status"] { position: absolute; top: 146px; right: 0; width: max-content; padding: 4px 8px; color: #8b4b34; background: #fff; border: 1px solid #d4dce6; border-radius: 4px; }
      .navbar .enpl-theme-picker [role="status"]:empty { display: none; }
      @media (max-width: 1199px) { .navbar .enpl-theme-picker { position: relative; top: auto; right: auto; float: right; margin: 5px 20px; } }


      /* Poster-inspired pop: mist blue, cherry pink, and small sunny accents. */
      body.enpl-ticket-page.enpl-pop-page { --enpl-font-heading: var(--enpl-font-body); color: #26334b; background: #bacded; }
      .enpl-ticket-page.enpl-pop-page a { color: #2569a0; }
      .enpl-ticket-page.enpl-pop-page a:hover { color: #c32b61; }
      .enpl-ticket-page.enpl-pop-page .navbar-inner { background: #202d43; border-bottom: 3px solid #ef658e; }
      .enpl-ticket-page.enpl-pop-page .navbar .nav > li > a { color: #edf2ff; }
      .enpl-ticket-page.enpl-pop-page .navbar .nav > li > a:hover { color: #ffce41; }
      .enpl-ticket-page.enpl-pop-page .navbar .nav > .active > a { background: #34445e; border-color: #ffce41; }
      .enpl-ticket-page.enpl-pop-page :is(.span8.page, .span4.page) { background: #fffdf8; border-radius: 16px; box-shadow: none; }
      .enpl-ticket-page.enpl-pop-page .span4.page { background: #f5f4fd; }
      .enpl-ticket-page.enpl-pop-page .gb_subtitle { position: relative; margin: 12px 14px; padding: 10px 14px; border: 0; border-radius: 9px; color: #fff; background: #267cae; text-indent: 0; font-size: 18px; font-weight: 500; letter-spacing: .01em; }
      .enpl-ticket-page.enpl-pop-page .gb_subtitle::after { content: ""; position: absolute; top: -4px; right: 15px; width: 10px; height: 10px; background: #ffce41; transform: rotate(15deg); }
      .enpl-ticket-page.enpl-pop-page .span4 .gb_subtitle { background: #4c557a; font-size: 16px; }
      .enpl-ticket-page.enpl-pop-page .gb_event_list > ul > li { border-color: #e2e4ef; }
      .enpl-ticket-page.enpl-pop-page .gb_event_list > ul > li > .date > p:first-child { display: inline-block; padding: 3px 7px; border-radius: 4px; background: #e4eefb; color: #295f90; font-size: 14px; }
      .enpl-ticket-page.enpl-pop-page .gb_event_list > ul > li:nth-child(even) > .date > p:first-child { background: #fce4ed; color: #a4315b; }
      .enpl-ticket-page.enpl-pop-page .gb_event_list > ul > li > .date img { border-radius: 8px; border-color: #dfe5f0; }
      .enpl-ticket-page.enpl-pop-page .gb_event_list > ul > li > .event h4 a { color: #26334b; font-weight: 500; }
      .enpl-ticket-page.enpl-pop-page .gb_event_list .event .place { color: #59647b; }
      .enpl-ticket-page.enpl-pop-page .gb_event_list .actor > ul > li:not(.enpl-followed-actor) > a { color: #59647b; }
      .enpl-ticket-page.enpl-pop-page .enpl-followed-actor > a { color: var(--enpl-metal-ink); }
      .enpl-ticket-page.enpl-pop-page .gb_event_list > ul > li > .note_count p { color: #a53b65; background: #ffe8ef; border-radius: 9px; box-shadow: none; }
      .enpl-ticket-page.enpl-pop-page .gb_score_table { background: #e7eafa; border-color: #d8dcf1; border-radius: 10px; }
      .enpl-ticket-page.enpl-pop-page .gb_score_table a { color: #685598; }
      .enpl-ticket-page.enpl-pop-page .enpl-profile-mode { color: #59647b; }
      .enpl-ticket-page.enpl-pop-page .enpl-profile-mode select { color: #43536d; background: #fffdf8; border-color: #d4d9ea; border-radius: 8px; }
      .enpl-ticket-page.enpl-pop-page .enpl-profile-actors { background: #fffdf8; border-color: #dce0ef; border-radius: 12px; }
      .enpl-ticket-page.enpl-pop-page .enpl-profile-actors > li + li > a { border-color: #e6e7f0; }
      .enpl-ticket-page.enpl-pop-page :is(.enpl-profile-scale-note, .enpl-personal-note, .enpl-schedule-note) { color: #637089; }
      .enpl-ticket-page.enpl-pop-page .enpl-personal { margin: 14px; border: 1px solid #dce0f1; border-left: 5px solid #ffca36; border-radius: 12px; background: #eef0fc; }
      .enpl-ticket-page.enpl-pop-page .enpl-personal-summary { color: #3b4667; font-weight: 500; }
      .enpl-ticket-page.enpl-pop-page .enpl-personal :is(h2, h3) { color: #3b4667; }
      .enpl-ticket-page.enpl-pop-page .enpl-personal-eyebrow { color: #a23e67; }
      .enpl-ticket-page.enpl-pop-page .enpl-personal-tabs { border-color: #dadff0; }
      .enpl-ticket-page.enpl-pop-page :is(.enpl-personal-button, .enpl-interest-sort-button, .enpl-schedule-date-select),
      .enpl-ticket-page.enpl-pop-page .enpl-personal :is(input[type="month"], select) { color: #a3315b; background: #fff8fb; border: 1px solid #e9bacd; border-radius: 8px; }
      .enpl-ticket-page.enpl-pop-page :is(.enpl-personal-button, .enpl-interest-sort-button):hover:not(:disabled) { color: #832448; background: #ffe4ee; border-color: #da8eac; }
      .enpl-ticket-page.enpl-pop-page .enpl-personal-tabs [aria-pressed="true"],
      .enpl-ticket-page.enpl-pop-page .enpl-schedule-controls .enpl-interest-sort-button[aria-pressed="true"] { color: #fff; background: #cc356b; border-color: #cc356b; }
      .enpl-ticket-page.enpl-pop-page .enpl-personal-stats > div { background: #fffafc; border-color: #e7dbea; border-radius: 10px; }
      .enpl-ticket-page.enpl-pop-page .enpl-personal-stats strong { color: #b73769; }
      .enpl-ticket-page.enpl-pop-page :is(.enpl-calendar-weekday, .enpl-personal-stats span, .enpl-recap-months > div) { color: #637089; }
      .enpl-ticket-page.enpl-pop-page .enpl-calendar-day { color: #59647b; background: #f9f9ff; }
      .enpl-ticket-page.enpl-pop-page .enpl-calendar-busy { color: #a3315b; background: #fbd8e6; }
      .enpl-ticket-page.enpl-pop-page .enpl-calendar-today { border-color: #e3aa16; }
      .enpl-ticket-page.enpl-pop-page .enpl-calendar-day[aria-pressed="true"] { outline-color: #c7376b; }
      .enpl-ticket-page.enpl-pop-page .enpl-recap-bar { background: linear-gradient(#f093b6, #8a8bc9); }
      .enpl-ticket-page.enpl-pop-page :is(.enpl-personal-event > a, .enpl-recap-ranking > a) { color: #79549a; }
      .enpl-ticket-page.enpl-pop-page :is(.enpl-personal-event, .enpl-recap-ranking > a) { border-color: #e1deef; }
      .enpl-ticket-page.enpl-pop-page .enpl-milestone-card { background: #fffdf8; }
      .enpl-ticket-page.enpl-pop-page .enpl-schedule-day { border: 1px solid #dae0ef; border-top: 4px solid #287ead; border-radius: 12px; background: #fffdf8; overflow: hidden; }
      .enpl-ticket-page.enpl-pop-page .enpl-schedule-day:nth-child(even) { border-top-color: #dc4b80; }
      .enpl-ticket-page.enpl-pop-page .enpl-schedule-day-header { background: #e8f0fc; border-color: #dce3ef; }
      .enpl-ticket-page.enpl-pop-page .enpl-schedule-day:nth-child(even) .enpl-schedule-day-header { background: #fce8f0; }
      .enpl-ticket-page.enpl-pop-page .enpl-schedule-calendar { border-color: #cdd7ea; }
      .enpl-ticket-page.enpl-pop-page .enpl-schedule-calendar strong { color: #285d89; }
      .enpl-ticket-page.enpl-pop-page .enpl-schedule-day-count { background: #ffce41; color: #57420b; border: 0; border-radius: 5px; }
      .enpl-ticket-page.enpl-pop-page .enpl-schedule-row { background: #fffdf8; }
      .enpl-ticket-page.enpl-pop-page .enpl-schedule-title { color: #26334b; font-weight: 500; }
      .enpl-ticket-page.enpl-pop-page .enpl-schedule-time { color: #b73769; }
      .enpl-ticket-page.enpl-pop-page :is(.enpl-schedule-meta, .enpl-schedule-venue, .enpl-schedule-time-label, .enpl-schedule-date-caption > small, .enpl-schedule-calendar small) { color: #637089; }
      .enpl-ticket-page.enpl-pop-page .enpl-schedule-gap { color: #74628d; background: #f4f1fc; }
      .enpl-ticket-page.enpl-pop-page .enpl-schedule-overlap { color: #a3315b; background: #fce5ee; }
      .enpl-ticket-page.enpl-pop-page :is(.enpl-date-search-link, .enpl-venue-link) { color: #a3315b; background: #fff1f7; border-color: #e9c3d3; border-radius: 5px; }
      .enpl-ticket-page.enpl-pop-page :focus-visible { outline-color: #c7376b; }
      @media (hover: hover) { .enpl-ticket-page.enpl-pop-page .enpl-schedule-row:hover { background: #f9f7ff; } }
      @media (prefers-contrast: more) { .enpl-ticket-page.enpl-pop-page :is(.gb_subtitle, .enpl-personal, .enpl-profile-actors, .enpl-schedule-day) { border: 1px solid #66738b; } }


      /* Analyzer-inspired lists: quiet surfaces, clear dates, and restrained blue accents. */
      body.enpl-ticket-page.enpl-analyzer-page {
        --enpl-analyzer-accent: #5b8def;
        --enpl-analyzer-strong: #3b6fdf;
        --enpl-analyzer-muted: #888;
        --enpl-analyzer-border: #e5e5e5;
        --enpl-font-heading: var(--enpl-font-body);
        color: #111;
        background: #f5f5f7;
      }
      .enpl-ticket-page.enpl-analyzer-page a { color: var(--enpl-analyzer-strong); }
      .enpl-ticket-page.enpl-analyzer-page .navbar-inner { background: #2c3e50; border-bottom: 0; box-shadow: none; }
      .enpl-ticket-page.enpl-analyzer-page .navbar .nav > li > a { color: #fff; }
      .enpl-ticket-page.enpl-analyzer-page .navbar .nav > li > a:hover { color: #fff; background: rgba(255, 255, 255, .1); }
      .enpl-ticket-page.enpl-analyzer-page .navbar .nav > .active > a { color: #fff; background: rgba(91, 141, 239, .18); border-bottom: 2px solid var(--enpl-analyzer-accent); }
      .enpl-ticket-page.enpl-analyzer-page .navbar .enpl-theme-picker { color: #fff; }
      .enpl-ticket-page.enpl-analyzer-page :is(.span8.page, .span4.page) { box-sizing: border-box; border: 1px solid var(--enpl-analyzer-border); border-radius: 12px; background: #fff; box-shadow: none; }
      .enpl-ticket-page.enpl-analyzer-page .gb_subtitle { margin: 0; padding: 10px 14px; border: 0; border-bottom: 1px solid var(--enpl-analyzer-border); color: #111; background: #fff; text-indent: 0; font-size: 16px; font-weight: 600; letter-spacing: 0; }
      .enpl-ticket-page.enpl-analyzer-page .gb_event_list > ul > li { border-bottom-color: var(--enpl-analyzer-border); }
      .enpl-ticket-page.enpl-analyzer-page .enpl-event-row {
        grid-template-columns: 104px minmax(0, 1fr) 48px;
        gap: 12px;
        padding: 12px !important;
        border-bottom: 1px solid var(--enpl-analyzer-border);
        background: #fff;
      }
      .enpl-ticket-page.enpl-analyzer-page.enpl-compact-enabled .enpl-event-row > .date img { display: none; }
      .enpl-ticket-page.enpl-analyzer-page .enpl-event-row > .date > p:first-child {
        margin-bottom: 8px;
        color: #555;
        font-size: 12px;
        line-height: 1.5;
      }
      .enpl-ticket-page.enpl-analyzer-page .enpl-event-row > .event h4 { margin-bottom: 4px; line-height: 1.5; }
      .enpl-ticket-page.enpl-analyzer-page .enpl-event-row > .event h4 a { font-size: 15px; line-height: 1.5; }
      .enpl-ticket-page.enpl-analyzer-page .enpl-event-row > .event .place { margin: 3px 0; color: #666; font-size: 12px; line-height: 1.55; }
      .enpl-ticket-page.enpl-analyzer-page .enpl-event-row > .event .actor { margin-top: 6px; color: #666; font-size: 12px; line-height: 1.6; }
      .enpl-ticket-page.enpl-analyzer-page .enpl-event-row > .note_count { padding-top: 1px; }
      .enpl-ticket-page.enpl-analyzer-page .enpl-event-row > .note_count p {
        padding: 3px 7px;
        border: 0;
        border-radius: 999px;
        color: var(--enpl-analyzer-strong);
        background: #eef3ff;
        box-shadow: none;
        font-size: 12px;
        line-height: 1.5;
      }
      .enpl-ticket-page.enpl-analyzer-page .enpl-event-row > .note_count p.enpl-note-count-quiet { color: var(--enpl-analyzer-strong); }
      .enpl-ticket-page.enpl-analyzer-page .enpl-event-row > .note_count p.enpl-note-count-warm { color: #a86a12; background: #fff5dc; }
      .enpl-ticket-page.enpl-analyzer-page .enpl-event-row > .note_count p.enpl-note-count-hot { color: #c7443a; background: #fff0ee; }
      .enpl-ticket-page.enpl-analyzer-page .enpl-event-row > .note_count p.enpl-note-count-very-hot { color: #b83235; background: #ffe9e8; }
      .enpl-ticket-page.enpl-analyzer-page .gb_event_list .event h4 a { color: #111; font-size: 15px; font-weight: 600; }
      .enpl-ticket-page.enpl-analyzer-page .gb_event_list .event h4 a:hover { color: var(--enpl-analyzer-strong); }
      .enpl-ticket-page.enpl-analyzer-page .gb_event_list .event .place,
      .enpl-ticket-page.enpl-analyzer-page .gb_event_list .actor > ul > li:not(.enpl-followed-actor) > a { color: #666; }
      .enpl-ticket-page.enpl-analyzer-page .enpl-followed-actor > a { color: var(--enpl-metal-ink); }
      .enpl-ticket-page.enpl-analyzer-page .gb_event_list > ul > li > .date { padding: 0; background: transparent; }
      .enpl-ticket-page.enpl-analyzer-page .gb_event_list > ul > li > .date > p:first-child { font-weight: 600; }
      .enpl-ticket-page.enpl-analyzer-page .gb_users_side_profile,
      .enpl-ticket-page.enpl-analyzer-page .enpl-profile-actors { border-color: var(--enpl-analyzer-border); border-radius: 12px; background: #fff; box-shadow: none; }
      .enpl-ticket-page.enpl-analyzer-page .gb_score_table { border-color: var(--enpl-analyzer-border); border-radius: 12px; background: #f5f5f7; box-shadow: none; }
      .enpl-ticket-page.enpl-analyzer-page .enpl-personal { border: 1px solid var(--enpl-analyzer-border); border-radius: 12px; color: #111; background: #fff; }
      .enpl-ticket-page.enpl-analyzer-page .enpl-personal-summary,
      .enpl-ticket-page.enpl-analyzer-page .enpl-personal :is(h2, h3) { color: #2c3e50; }
      .enpl-ticket-page.enpl-analyzer-page :is(.enpl-personal-note, .enpl-schedule-note, .enpl-profile-scale-note, .enpl-recap-months > div) { color: var(--enpl-analyzer-muted); }
      .enpl-ticket-page.enpl-analyzer-page :is(.enpl-personal-button, .enpl-interest-sort-button, .enpl-schedule-date-select),
      .enpl-ticket-page.enpl-analyzer-page .enpl-personal :is(input[type="month"], select) { border-color: var(--enpl-analyzer-border); border-radius: 8px; color: #344352; background: #fff; }
      .enpl-ticket-page.enpl-analyzer-page :is(.enpl-personal-button, .enpl-interest-sort-button):hover:not(:disabled) { border-color: #b6c9ef; color: var(--enpl-analyzer-strong); background: #f2f6ff; }
      .enpl-ticket-page.enpl-analyzer-page .enpl-personal-tabs [aria-pressed="true"],
      .enpl-ticket-page.enpl-analyzer-page .enpl-schedule-controls .enpl-interest-sort-button[aria-pressed="true"] { border-color: var(--enpl-analyzer-strong); color: #fff; background: var(--enpl-analyzer-strong); }
      .enpl-ticket-page.enpl-analyzer-page .enpl-personal-stats > div { border-color: var(--enpl-analyzer-border); border-radius: 8px; background: #fff; }
      .enpl-ticket-page.enpl-analyzer-page .enpl-personal-stats strong { color: var(--enpl-analyzer-strong); }
      .enpl-ticket-page.enpl-analyzer-page .enpl-recap-bar { background: var(--enpl-analyzer-accent); }
      .enpl-ticket-page.enpl-analyzer-page .enpl-calendar-day { border-radius: 8px; color: #555; background: #f5f5f7; }
      .enpl-ticket-page.enpl-analyzer-page .enpl-calendar-busy { color: var(--enpl-analyzer-strong); background: #eaf1ff; }
      .enpl-ticket-page.enpl-analyzer-page .enpl-calendar-today { border-color: var(--enpl-analyzer-accent); }
      .enpl-ticket-page.enpl-analyzer-page .enpl-calendar-day[aria-pressed="true"] { outline-color: var(--enpl-analyzer-strong); }
      .enpl-ticket-page.enpl-analyzer-page :is(.enpl-personal-event, .enpl-recap-ranking > a) { border-color: var(--enpl-analyzer-border); }
      .enpl-ticket-page.enpl-analyzer-page .enpl-milestone-card { border-color: var(--enpl-analyzer-border); border-radius: 8px; background: #fff; }
      .enpl-ticket-page.enpl-analyzer-page .enpl-schedule { color: #111; }
      .enpl-ticket-page.enpl-analyzer-page .enpl-schedule-day { margin-bottom: 12px; border: 1px solid var(--enpl-analyzer-border); border-radius: 12px; background: #fff; overflow: hidden; }
      .enpl-ticket-page.enpl-analyzer-page .enpl-schedule-day-header { padding: 12px; border-bottom: 1px solid var(--enpl-analyzer-border); background: #fff; }
      .enpl-ticket-page.enpl-analyzer-page .enpl-schedule-day > summary::after { color: var(--enpl-analyzer-strong); }
      .enpl-ticket-page.enpl-analyzer-page .enpl-schedule-day > summary:focus-visible,
      .enpl-ticket-page.enpl-analyzer-page :focus-visible { outline-color: var(--enpl-analyzer-accent); }
      .enpl-ticket-page.enpl-analyzer-page .enpl-schedule-date { gap: 10px; font-size: 14px; }
      .enpl-ticket-page.enpl-analyzer-page .enpl-schedule-calendar { display: flex; align-items: baseline; gap: 5px; min-width: 0; padding: 0; border: 0; }
      .enpl-ticket-page.enpl-analyzer-page .enpl-schedule-calendar small,
      .enpl-ticket-page.enpl-analyzer-page .enpl-schedule-date-caption > small { color: var(--enpl-analyzer-muted); font-size: 11px; letter-spacing: 0; }
      .enpl-ticket-page.enpl-analyzer-page .enpl-schedule-calendar strong { color: #111; font-size: 20px; }
      .enpl-ticket-page.enpl-analyzer-page .enpl-schedule-date-caption { display: flex; align-items: baseline; gap: 8px; }
      .enpl-ticket-page.enpl-analyzer-page .enpl-schedule-date-caption > span { color: #555; font-size: 13px; letter-spacing: 0; }
      .enpl-ticket-page.enpl-analyzer-page .enpl-schedule-day-count { padding: 3px 8px; border: 0; border-radius: 999px; color: var(--enpl-analyzer-strong); background: #eef3ff; font-size: 11px; letter-spacing: 0; }
      .enpl-ticket-page.enpl-analyzer-page .enpl-schedule-row { grid-template-columns: 56px minmax(0, 1fr) auto; gap: 12px; padding: 12px; border-top: 1px solid var(--enpl-analyzer-border); background: #fff; }
      .enpl-ticket-page.enpl-analyzer-page .enpl-schedule-day-body > .enpl-schedule-row:first-child { border-top: 0; }
      .enpl-ticket-page.enpl-analyzer-page .enpl-schedule-clock { gap: 4px; padding: 0 10px 0 0; border-right: 1px solid var(--enpl-analyzer-border); }
      .enpl-ticket-page.enpl-analyzer-page .enpl-schedule-time { color: var(--enpl-analyzer-strong); font-size: 17px; font-weight: 700; letter-spacing: 0; font-variant-numeric: tabular-nums; }
      .enpl-ticket-page.enpl-analyzer-page .enpl-schedule-time-label,
      .enpl-ticket-page.enpl-analyzer-page .enpl-schedule-meta,
      .enpl-ticket-page.enpl-analyzer-page .enpl-schedule-venue { color: var(--enpl-analyzer-muted); font-size: 12px; letter-spacing: 0; }
      .enpl-ticket-page.enpl-analyzer-page .enpl-schedule-title { color: #111; font-size: 14px; font-weight: 600; line-height: 1.5; }
      .enpl-ticket-page.enpl-analyzer-page .enpl-schedule-title:hover,
      .enpl-ticket-page.enpl-analyzer-page .enpl-schedule-venue:hover { color: var(--enpl-analyzer-strong); }
      .enpl-ticket-page.enpl-analyzer-page .enpl-schedule-meta { margin-top: 4px; }
      .enpl-ticket-page.enpl-analyzer-page .enpl-schedule-poster { border-color: var(--enpl-analyzer-border); border-radius: 8px; background: #f5f5f7; }
      .enpl-ticket-page.enpl-analyzer-page .enpl-schedule-gap { display: block; margin: 0; padding: 6px 12px 6px 80px; color: var(--enpl-analyzer-muted); background: #f5f5f7; text-align: left; }
      .enpl-ticket-page.enpl-analyzer-page .enpl-schedule-gap::before,
      .enpl-ticket-page.enpl-analyzer-page .enpl-schedule-gap::after { display: none; }
      .enpl-ticket-page.enpl-analyzer-page .enpl-schedule-overlap { border-left: 3px solid #d5a14d; color: #795b2d; background: #fff8ea; }
      .enpl-ticket-page.enpl-analyzer-page :is(.enpl-date-search-link, .enpl-venue-link) { border-color: #d7e3fa; border-radius: 6px; color: var(--enpl-analyzer-strong); background: #f2f6ff; }
      @media (hover: hover) {
        .enpl-ticket-page.enpl-analyzer-page .enpl-event-row:hover { background: #f8faff; }
      }
      @media (hover: hover) { .enpl-ticket-page.enpl-analyzer-page .enpl-schedule-row:hover { background: #f8faff; } }
      @media (max-width: 600px) {
        .enpl-ticket-page.enpl-analyzer-page .enpl-event-row { grid-template-columns: 76px minmax(0, 1fr) 40px; gap: 8px; padding: 10px 8px !important; }
        .enpl-ticket-page.enpl-analyzer-page .enpl-event-row > .date > p:first-child { font-size: 11px; overflow-wrap: anywhere; }
        .enpl-ticket-page.enpl-analyzer-page .enpl-event-row > .event h4 a { font-size: 14px; }
        .enpl-ticket-page.enpl-analyzer-page .enpl-event-row > .event .place,
        .enpl-ticket-page.enpl-analyzer-page .enpl-event-row > .event .actor { font-size: 11px; }
        .enpl-ticket-page.enpl-analyzer-page .enpl-event-row > .note_count p { padding: 2px 5px; font-size: 11px; }
        .enpl-ticket-page.enpl-analyzer-page .enpl-schedule-row { grid-template-columns: 54px minmax(0, 1fr); gap: 12px; padding: 12px; }
        .enpl-ticket-page.enpl-analyzer-page .enpl-schedule-poster { display: none; }
        .enpl-ticket-page.enpl-analyzer-page .enpl-schedule-gap { padding-left: 78px; }
      }
      @media (prefers-contrast: more) {
        .enpl-ticket-page.enpl-analyzer-page :is(.gb_subtitle, .enpl-personal, .enpl-profile-actors, .enpl-schedule-day) { border-color: #555; }
        .enpl-ticket-page.enpl-analyzer-page :is(.enpl-personal-note, .enpl-schedule-note, .enpl-schedule-meta, .enpl-schedule-gap) { color: #555; }
      }

    `);
  }
})();
