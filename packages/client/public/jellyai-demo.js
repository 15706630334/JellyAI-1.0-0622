(function () {
  var DEMO_QUERY = "demo";
  var NAV_ROOT_SELECTOR = ".sidebar-nav, .app-sidebar, aside, nav";
  var moreNavOpen = true;
  var activeMoreNavLabel = "";
  var observerPending = false;
  var routeChunksPrefetched = false;
  var demos = {
    "knowledge-base": {
      label: "报价表更新",
      icon: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M4 4.5A2.5 2.5 0 0 1 6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5z"/><path d="M8 7h8"/><path d="M8 11h6"/></svg>',
      html: renderKnowledgeBaseCenter
    },
    "tickets": {
      label: "工单反馈",
      icon: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 3h12a2 2 0 0 1 2 2v14l-4-2-4 2-4-2-4 2V5a2 2 0 0 1 2-2z"/><path d="M8 8h8"/><path d="M8 12h6"/></svg>',
      html: renderTicketCenter
    },
    "customer-service": {
      label: "智能客服",
      icon: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 10a6 6 0 0 0-12 0v4"/><path d="M6 14a2 2 0 0 1-2-2v-1a2 2 0 0 1 2-2"/><path d="M18 14a2 2 0 0 0 2-2v-1a2 2 0 0 0-2-2"/><path d="M14 18h-2a2 2 0 0 1-2-2v0"/><path d="M18 14v1a3 3 0 0 1-3 3h-1"/></svg>',
      html: renderCustomerService
    },
    "customer-followup": {
      label: "客户跟进",
      icon: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16 21v-2a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v2"/><circle cx="9.5" cy="7" r="4"/><path d="M17 11l2 2 4-4"/><path d="M18 20h3"/></svg>',
      html: renderCustomerFollowup
    }
  };

  function getDemoKey() {
    var hash = window.location.hash || "";
    var query = hash.indexOf("?") >= 0 ? hash.slice(hash.indexOf("?") + 1) : "";
    return new URLSearchParams(query).get(DEMO_QUERY);
  }

  function routeToDemo(key) {
    activeMoreNavLabel = "";
    window.location.hash = "#/hermes/chat?" + DEMO_QUERY + "=" + encodeURIComponent(key);
    setTimeout(renderCurrentDemo, 0);
  }

  function getMain() {
    return document.querySelector(".app-main") || document.querySelector("main");
  }

  function ensureJellyAIBranding() {
    document.title = "JellyAI";
    if (!document.body) return;
    var walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
      acceptNode: function (node) {
        var parent = node.parentElement;
        if (!parent || /SCRIPT|STYLE|TEXTAREA|INPUT/.test(parent.tagName || "")) return NodeFilter.FILTER_REJECT;
        return /Hermes/.test(node.nodeValue || "") ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
      }
    });
    var nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    nodes.forEach(function (node) {
      node.nodeValue = String(node.nodeValue || "")
        .replace(/Hermes Web UI/g, "JellyAI")
        .replace(/Hermes Agent/g, "JellyAI Agent")
        .replace(/\bHermes\b/g, "JellyAI");
    });
  }

  function prefetchOriginalRouteChunks() {
    if (routeChunksPrefetched) return;
    routeChunksPrefetched = true;
  }

  function enableModelControls() {
    return;
  }

  function isChatRoute() {
    var hash = window.location.hash || "";
    return hash.indexOf("#/hermes/chat") === 0 && !getDemoKey();
  }

  function ensureChatCreditBar() {
    Array.prototype.slice.call(document.querySelectorAll(".jellyai-chat-credit-bar")).forEach(function (bar) {
      bar.remove();
    });
  }

  function findMessageEntry() {
    var nodes = Array.prototype.slice.call(document.querySelectorAll("textarea, input, [contenteditable='true'], [role='textbox']"));
    return nodes.find(function (node) {
      var text = [
        node.getAttribute("placeholder"),
        node.getAttribute("aria-label"),
        node.textContent,
        node.getAttribute("data-placeholder")
      ].join(" ");
      return /输入消息|Enter 发送|Shift\+Enter|message/i.test(text);
    });
  }

  function findComposerRoot(entry) {
    var node = entry;
    var best = entry.parentElement || entry;
    for (var index = 0; node && index < 8; index += 1) {
      var rect = node.getBoundingClientRect ? node.getBoundingClientRect() : null;
      var buttons = node.querySelectorAll ? node.querySelectorAll("button").length : 0;
      var text = node.textContent || "";
      if (rect && rect.width > 320 && rect.height <= 180 && rect.bottom > window.innerHeight - 220 && (buttons >= 2 || /发送|Send/.test(text))) {
        best = node;
      }
      node = node.parentElement;
    }
    return best;
  }

  function ensureComposerVisible() {
    Array.prototype.slice.call(document.querySelectorAll(".jellyai-composer-lift")).forEach(function (node) {
      node.classList.remove("jellyai-composer-lift");
    });
  }

  function findBestNavRoot() {
    var nativeSidebarNav = document.querySelector(".sidebar-nav");
    if (nativeSidebarNav) return nativeSidebarNav;
    var roots = Array.prototype.slice.call(document.querySelectorAll(NAV_ROOT_SELECTOR));
    var scored = roots
      .map(function (node) {
        var text = node.textContent || "";
        var score = 0;
        if (/对话|历史|群聊|任务|搜索|Chat|History/.test(text)) score += 5;
        if (node.querySelector(".nav-item")) score += 5;
        if (node.className && String(node.className).indexOf("sidebar") >= 0) score += 3;
        return { node: node, score: score };
      })
      .sort(function (a, b) {
        return b.score - a.score;
      });
    return scored.length && scored[0].score > 0 ? scored[0].node : null;
  }

  function findInsertContainer(navRoot) {
    var existingItems = Array.prototype.slice.call(navRoot.querySelectorAll(".nav-item"));
    var agentItem = existingItems.find(function (item) {
      return /任务|Jobs|Skills|技能|渠道|Channels/.test(item.textContent || "");
    });
    return agentItem && agentItem.parentElement ? agentItem.parentElement : navRoot;
  }

  function createButton(key, demo) {
    var button = document.createElement("a");
    button.href = "#/hermes/chat?" + DEMO_QUERY + "=" + encodeURIComponent(key);
    button.className = "route-link-item nav-item jellyai-demo-nav";
    button.dataset.jellyaiDemo = key;
    button.setAttribute("onclick", "event.preventDefault();event.stopPropagation();window.location.href=this.getAttribute('href');return false;");
    button.setAttribute("aria-label", demo.label);
    button.innerHTML = demo.icon + '<span class="nav-label">' + demo.label + "</span>";
    button.addEventListener("click", function (event) {
      event.preventDefault();
      event.stopPropagation();
      routeToDemo(key);
    });
    return button;
  }

  function createSkillProxyButton() {
    var button = document.createElement("a");
    button.href = "#/hermes/skills";
    button.className = "nav-item jellyai-demo-nav jellyai-skill-proxy";
    button.dataset.jellyaiSkillProxy = "true";
    button.setAttribute("onclick", "event.preventDefault();event.stopPropagation();window.location.href=this.getAttribute('href');return false;");
    button.setAttribute("aria-label", "技能");
    button.innerHTML = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 18h6"/><path d="M10 22h4"/><path d="M8.5 14.5a6 6 0 1 1 7 0c-.9.7-1.5 1.8-1.5 3h-4c0-1.2-.6-2.3-1.5-3z"/></svg><span class="nav-label">技能</span>';
    return button;
  }

  var extraNavItems = [
    { label: "任务", match: /^(任务|Jobs)$/i, hash: "#/hermes/jobs" },
    { label: "看板", match: /^(看板|Kanban)$/i, hash: "#/hermes/kanban" },
    { label: "频道", match: /^(频道|Channels)$/i, hash: "#/hermes/channels" },
    { label: "插件", match: /^(插件|Plugins)$/i, hash: "#/hermes/plugins" },
    { label: "记忆", match: /^(记忆|Memory)$/i, hash: "#/hermes/memory" },
    { label: "模型", match: /^(模型|Models)$/i, hash: "#/hermes/models" },
    { label: "日志", match: /^(日志|Logs)$/i, hash: "#/hermes/logs" },
    { label: "用量", match: /^(用量|Usage)$/i, hash: "#/hermes/usage" },
    { label: "网关", match: /^(网关|Gateways)$/i, hash: "#/hermes/settings" },
    { label: "性能监控", match: /^(性能监控|Performance)$/i, hash: "#/hermes/performance" },
    { label: "技能用量", match: /^(技能用量|SkillsUsage)$/i, hash: "#/hermes/skills-usage" },
    { label: "用户", match: /^(用户|Profiles)$/i, hash: "#/hermes/profiles" },
    { label: "设置", match: /^(设置|Settings)$/i, hash: "#/hermes/settings" }
  ];

  function extraNavIcon(label) {
    var icons = {
      "任务": '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="17" rx="2"/><path d="M8 2v4"/><path d="M16 2v4"/><path d="M3 10h18"/></svg>',
      "看板": '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/><path d="M15 4v16"/></svg>',
      "频道": '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 5h16"/><path d="M4 12h16"/><path d="M4 19h16"/><path d="M8 3v4"/><path d="M16 10v4"/></svg>',
      "插件": '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 3v4"/><path d="M16 3v4"/><path d="M7 7h10v4a5 5 0 0 1-10 0V7z"/><path d="M12 16v5"/></svg>',
      "记忆": '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 4h9a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3V5a1 1 0 0 1 1-1z"/><path d="M8 8h7"/><path d="M8 12h6"/></svg>',
      "模型": '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 2v3"/><path d="M12 19v3"/><path d="M4.9 4.9 7 7"/><path d="M17 17l2.1 2.1"/><path d="M2 12h3"/><path d="M19 12h3"/><circle cx="12" cy="12" r="4"/></svg>',
      "日志": '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 3h9l3 3v15H6z"/><path d="M14 3v4h4"/><path d="M9 12h6"/><path d="M9 16h6"/></svg>',
      "用量": '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20V10"/><path d="M10 20V4"/><path d="M16 20v-7"/><path d="M22 20H2"/></svg>',
      "网关": '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M7 9h10"/><path d="M7 13h4"/><path d="M15 13h2"/></svg>',
      "性能监控": '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12h4l2-6 4 12 2-6h6"/></svg>',
      "技能用量": '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v4"/><path d="M7 8h10"/><path d="M8 12h8"/><path d="M6 21h12"/><path d="M9 21v-5h6v5"/></svg>',
      "用户": '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="7" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/></svg>',
      "设置": '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1-2 3.4-.2-.1a1.7 1.7 0 0 0-2 .3 1.7 1.7 0 0 0-.7 1.4H9.1a1.7 1.7 0 0 0-.7-1.4 1.7 1.7 0 0 0-2-.3l-.2.1-2-3.4.1-.1A1.7 1.7 0 0 0 4.6 15 1.7 1.7 0 0 0 3 14V10a1.7 1.7 0 0 0 1.6-1 1.7 1.7 0 0 0-.3-1.9l-.1-.1 2-3.4.2.1a1.7 1.7 0 0 0 2-.3A1.7 1.7 0 0 0 9.1 2h5.8a1.7 1.7 0 0 0 .7 1.4 1.7 1.7 0 0 0 2 .3l.2-.1 2 3.4-.1.1A1.7 1.7 0 0 0 19.4 9 1.7 1.7 0 0 0 21 10v4a1.7 1.7 0 0 0-1.6 1z"/></svg>'
    };
    return icons[label] || "";
  }

  function createMoreMenu() {
    var menu = document.createElement("div");
    menu.className = "jellyai-more-menu";
    menu.dataset.jellyaiMoreMenu = "true";
    menu.innerHTML = extraNavItems
      .map(function (item) {
        return '<a href="' + item.hash + '" class="nav-item jellyai-more-menu-item jellyai-demo-nav" data-jellyai-more-target="' + item.label + '" data-jellyai-more-hash="' + item.hash + '" onclick="event.preventDefault();event.stopPropagation();window.location.href=this.getAttribute(&quot;href&quot;);return false;" aria-label="' + item.label + '">' +
          extraNavIcon(item.label) + '<span class="nav-label">' + item.label + "</span></a>";
      })
      .join("");
    return menu;
  }

  function ensureFloatingMoreMenu() {
    Array.prototype.slice.call(document.querySelectorAll('[data-jellyai-floating-more-menu="true"]')).forEach(function (menu) {
      menu.remove();
    });
    return null;
  }

  function normalizeNavText(text) {
    return String(text || "")
      .replace(/\(beta\)/gi, "")
      .replace(/\s+/g, "");
  }

  function openOriginalNav(label) {
    var config = extraNavItems.find(function (item) {
      return item.label === label;
    });
    if (!config) return false;
    exitDemoPage();
    activeMoreNavLabel = label;
    if (window.location.hash !== config.hash) window.location.hash = config.hash;
    moreNavOpen = true;
    var currentNavRoot = findBestNavRoot();
    if (currentNavRoot) {
      applyMoreNavState(currentNavRoot);
      updateActiveNav();
    }
    return true;
  }

  function openMoreNavItem(event, label) {
    if (event) {
      event.preventDefault();
      event.stopPropagation();
    }
    return openOriginalNav(label);
  }

  function openSkillsRoute() {
    exitDemoPage();
    window.location.hash = "#/hermes/skills";
  }

  function navKey(item) {
    if (!item) return "";
    if (item.dataset && item.dataset.jellyaiAdminNav) return "后台管理";
    if (item.dataset && item.dataset.jellyaiDemo === "knowledge-base") return "报价表更新";
    if (item.dataset && item.dataset.jellyaiDemo === "tickets") return "工单反馈";
    if (item.dataset && item.dataset.jellyaiDemo === "customer-service") return "智能客服";
    if (item.dataset && item.dataset.jellyaiDemo === "customer-followup") return "客户跟进";
    var text = (item.textContent || "").replace(/\s+/g, "");
    if (/^对话$|^Chat$/i.test(text)) return "对话";
    if (/^历史$|^History$/i.test(text)) return "历史";
    if (/^搜索$|^Search$/i.test(text)) return "搜索";
    if (/^群聊/.test(text)) return "群聊";
    if (/^技能$|^Skills$/i.test(text)) return "技能";
    return text;
  }

  function ensureSidebarLayout(navRoot) {
    if (!navRoot) return;

    navRoot.classList.remove("jellyai-nav-more-open");
    if (document.body) document.body.classList.remove("jellyai-nav-more-open");

    Array.prototype.slice.call(navRoot.querySelectorAll("[data-jellyai-more-toggle], [data-jellyai-more-menu], [data-jellyai-skill-proxy]")).forEach(function (node) {
      node.remove();
    });

    Array.prototype.slice.call(document.querySelectorAll(".fun-link, .github-link, .website-link, a[href*='apikey.fun'], a[href*='github.com/EKKOLearnAI/hermes-web-ui'], a[href*='ekkolearnai.com']")).forEach(function (node) {
      node.remove();
    });

    Array.prototype.slice.call(navRoot.querySelectorAll(".nav-item")).forEach(function (node) {
      var text = normalizeNavText(node.textContent || "");
      var href = node.getAttribute && node.getAttribute("href") || "";
      if (/^(中转站|APIRelay)$/.test(text) || /apikey\.fun/.test(href)) node.remove();
    });

    Array.prototype.slice.call(navRoot.querySelectorAll(".nav-item, *")).forEach(function (node) {
      if (!node.classList) return;
      node.classList.remove(
        "jellyai-core-nav",
        "jellyai-extra-nav",
        "jellyai-secondary-nav",
        "jellyai-original-skill-nav",
        "jellyai-more-menu-nav",
        "jellyai-legacy-section-hidden"
      );
    });

    var hasNativeDemoLinks = Object.keys(demos).every(function (key) {
      return Array.prototype.slice.call(navRoot.querySelectorAll('[data-jellyai-demo="' + key + '"]')).some(function (node) {
        return !(node.closest && node.closest(".jellyai-demo-bottom-group"));
      });
    });
    if (hasNativeDemoLinks) {
      Array.prototype.slice.call(document.querySelectorAll(".jellyai-demo-bottom-group")).forEach(function (node) {
        node.remove();
      });
      return;
    }

    var group = Array.prototype.slice.call(document.querySelectorAll(".jellyai-demo-bottom-group")).find(function (node) {
      return node.parentElement === navRoot;
    });
    Array.prototype.slice.call(document.querySelectorAll(".jellyai-demo-bottom-group")).forEach(function (node) {
      if (node !== group) node.remove();
    });

    if (!group) {
      group = document.createElement("div");
      group.className = "nav-group jellyai-demo-bottom-group";
      group.innerHTML = '<div class="nav-group-title">JellyAI</div><div class="nav-group-items"></div>';
      navRoot.appendChild(group);
    }

    var items = group.querySelector(".nav-group-items");
    if (!items) {
      items = document.createElement("div");
      items.className = "nav-group-items";
      group.appendChild(items);
    }
    Object.keys(demos).forEach(function (key) {
      var existing = group.querySelector('[data-jellyai-demo="' + key + '"]');
      if (!existing) items.appendChild(createButton(key, demos[key]));
    });
    if (group.parentElement !== navRoot) navRoot.appendChild(group);
  }

  function hideLegacySectionLabels(navRoot) {
    Array.prototype.slice.call(navRoot.querySelectorAll("*")).forEach(function (node) {
      if (node.closest && node.closest(".nav-item")) {
        node.classList && node.classList.remove("jellyai-legacy-section-hidden");
        return;
      }
      if (node.classList && node.classList.contains("nav-item")) return;
      if (node.querySelector && node.querySelector(".nav-item")) return;
      var text = (node.textContent || "").replace(/\s+/g, "");
      if (/^(对话|代理|监控|系统)$/.test(text)) {
        node.classList.add("jellyai-legacy-section-hidden");
      }
    });
  }

  function applyMoreNavState(navRoot) {
    var toggle = navRoot.querySelector("[data-jellyai-more-toggle]");
    moreNavOpen = true;
    navRoot.classList.toggle("jellyai-nav-more-open", moreNavOpen);
    if (document.body) document.body.classList.toggle("jellyai-nav-more-open", moreNavOpen);
    if (toggle) toggle.classList.toggle("open", moreNavOpen);
    if (toggle) toggle.setAttribute("aria-expanded", moreNavOpen ? "true" : "false");
  }

  function toggleMoreNav(event) {
    if (event) {
      event.preventDefault();
      event.stopPropagation();
    }
    moreNavOpen = true;
    var navRoot = findBestNavRoot();
    if (navRoot) {
      ensureSidebarLayout(navRoot);
      applyMoreNavState(navRoot);
    }
  }

  function ensureDemoNav() {
    var navRoot = findBestNavRoot();
    if (!navRoot) return;
    ensureSidebarLayout(navRoot);
    navRoot.dataset.jellyaiNavReady = "true";
    updateActiveNav();
  }

  function updateActiveNav() {
    var key = getDemoKey();
    Array.prototype.forEach.call(document.querySelectorAll(".jellyai-demo-nav"), function (button) {
      button.classList.toggle("active", button.dataset.jellyaiDemo === key);
    });
    if (key && demos[key]) {
      Array.prototype.forEach.call(document.querySelectorAll(".nav-item:not(.jellyai-demo-nav)"), function (button) {
        button.classList.remove("active", "router-link-active", "router-link-exact-active");
      });
    }
    Array.prototype.forEach.call(document.querySelectorAll(".jellyai-demo-nav"), function (button) {
      button.setAttribute("aria-current", button.classList.contains("active") ? "page" : "false");
    });
  }

  function restoreMainFromDemo(main) {
    if (!main) return;
    Array.prototype.forEach.call(main.children, function (child) {
      child.classList.remove("jellyai-demo-hidden");
    });
    Array.prototype.slice.call(main.querySelectorAll(":scope > .jellyai-demo-page")).forEach(function (page) {
      page.remove();
    });
    delete main.dataset.jellyaiDemoPage;
  }

  function exitDemoPage() {
    restoreMainFromDemo(getMain());
    Array.prototype.slice.call(document.querySelectorAll(".jellyai-modal-backdrop")).forEach(function (modal) {
      modal.remove();
    });
  }

  function navigateFromDemo(anchor) {
    var href = anchor && anchor.getAttribute ? anchor.getAttribute("href") : "";
    if (!href || href.indexOf("#/hermes/") !== 0) return false;
    exitDemoPage();
    if (window.location.hash !== href) {
      window.location.hash = href;
    } else {
      renderCurrentDemo();
    }
    return true;
  }

  function hideMainForDemo(main, demoPage) {
    Array.prototype.forEach.call(main.children, function (child) {
      child.classList.toggle("jellyai-demo-hidden", child !== demoPage);
    });
  }

  function renderCurrentDemo() {
    var key = getDemoKey();
    updateActiveNav();
    var main = getMain();
    if (!main) return;
    if (!key || !demos[key]) {
      restoreMainFromDemo(main);
      return;
    }
    var existingPage = main.querySelector(":scope > .jellyai-demo-page");
    if (main.dataset.jellyaiDemoPage === key && existingPage) {
      hideMainForDemo(main, existingPage);
      if (key === "customer-service") setTimeout(initCustomerServiceChatPage, 0);
      if (key === "knowledge-base") setTimeout(initCustomerKnowledgePage, 0);
      if (key === "customer-followup") setTimeout(initCustomerFollowupPage, 0);
      if (key === "tickets") setTimeout(initTicketPage, 0);
      return;
    }
    restoreMainFromDemo(main);

    var template = document.createElement("template");
    template.innerHTML = demos[key].html();
    var page = template.content.firstElementChild;
    if (!page) return;
    main.dataset.jellyaiDemoPage = key;
    main.insertBefore(page, main.firstChild);
    hideMainForDemo(main, page);
    main.scrollTop = 0;
    if (key === "customer-service") setTimeout(initCustomerServiceChatPage, 0);
    if (key === "knowledge-base") setTimeout(initCustomerKnowledgePage, 0);
    if (key === "customer-followup") setTimeout(initCustomerFollowupPage, 0);
    if (key === "tickets") setTimeout(initTicketPage, 0);
  }

  function flowSteps(items) {
    return items
      .map(function (item, index) {
        var tag = index < 2 ? "配置" : index < 7 ? "AI处理" : "同步";
        return '<div class="jellyai-demo-step"><div class="jellyai-demo-step-number">' +
          String(index + 1).padStart(2, "0") +
          '</div><div class="jellyai-demo-step-title">' +
          item +
          '</div><div class="jellyai-demo-step-tag">' +
          tag +
          "</div></div>";
      })
      .join("");
  }

  function renderCustomerService() {
    return '<section class="jellyai-demo-page">' +
      '<header class="jellyai-demo-header"><div><div class="jellyai-demo-title">智能客服配置</div><div class="jellyai-demo-subtitle">配置微信客服、知识库、回复策略和客户意向识别。</div></div><div class="jellyai-demo-header-actions"><label class="jellyai-demo-action-btn" for="jellyai-modal-toggle-service-flow" onclick="document.getElementById(\'jellyai-modal-backdrop-service-flow\').style.display=\'flex\'">查看智能客服流程</label><div class="jellyai-demo-status">真实运行中</div></div></header>' +
      '<div class="jellyai-demo-content">' +
      '<div class="jellyai-demo-grid">' +
      wecomCard() +
      knowledgeCard() +
      configCard("reply", "回复策略", "自动优先", "低风险问题自动回复，高风险转人工确认") +
      configCard("intent", "意向标记", "开启", "自动识别高意向、犹豫、售后咨询等类型") +
      "</div>" +
      '<div class="jellyai-demo-panel jellyai-cs-panel" data-jellyai-cs-root>' +
      '<div class="jellyai-demo-panel-head"><div><div class="jellyai-demo-panel-title">智能客服问答</div><div class="jellyai-kb-muted">提问会先检索当前客户启用知识库，再调用 JellyAI 模型网关生成回复，并同步客户跟进。</div></div><span class="jellyai-demo-chip" data-jellyai-cs-mode>RAG 已启用</span></div>' +
      '<div class="jellyai-cs-messages" data-jellyai-cs-messages></div>' +
      '<form class="jellyai-cs-form" data-jellyai-cs-form><textarea name="message" rows="3" placeholder="输入客户问题，例如：企业版价格是多少？如何绑定企业微信？"></textarea><div class="jellyai-cs-form-actions"><label><input type="checkbox" name="sendWecom"> 回复后推送到企业微信</label><button class="jellyai-demo-action-btn" type="submit">检索并回复</button></div></form>' +
      '<div class="jellyai-kb-status" data-jellyai-cs-status></div>' +
      '</div>' +
      '<div class="jellyai-demo-columns service-dashboard">' +
      '<div class="jellyai-demo-panel"><div class="jellyai-demo-panel-head"><div class="jellyai-demo-panel-title">智能客服概览</div><label class="jellyai-demo-inline-btn" for="jellyai-modal-toggle-wechat" onclick="document.getElementById(\'jellyai-modal-backdrop-wechat\').style.display=\'flex\'">新增客服</label></div>' +
      '<div class="jellyai-service-list">' +
      serviceAgent("JellyAI 售前客服", "运行中", "微信客服", "今日接待 86", "自动回复率 78%", "高意向 12") +
      serviceAgent("JellyAI 售后客服", "运行中", "企微群聊", "今日接待 34", "自动回复率 71%", "待人工 5") +
      serviceAgent("价格咨询助手", "待优化", "公众号", "今日接待 21", "自动回复率 64%", "知识命中 89%") +
      "</div></div>" +
      '<div class="jellyai-demo-panel"><div class="jellyai-demo-panel-head"><div class="jellyai-demo-panel-title">运行情况</div><span class="jellyai-demo-chip">近 24 小时</span></div>' +
      '<div class="jellyai-runtime-grid">' +
      runtimeMetric("会话总量", "141", "+18%") +
      runtimeMetric("AI 已回复", "109", "平均 4.2 秒") +
      runtimeMetric("转人工", "17", "主要为退款/投诉") +
      runtimeMetric("同步线索", "32", "已进入跟进面板") +
      "</div>" +
      '<div class="jellyai-demo-message compact"><div class="jellyai-demo-message-title">实时提醒</div><div class="jellyai-demo-message-body">检测到「企业版报价」相关问题增加，建议检查价格政策文档是否为最新版本。</div></div>' +
      "</div></div>" +
      '<div class="jellyai-demo-panel"><div class="jellyai-demo-panel-head"><div class="jellyai-demo-panel-title">微信客服数据面板</div><span class="jellyai-demo-chip">企业微信</span></div>' +
      '<div class="jellyai-wechat-metrics">' +
      dataMetric("当前排队", "6", "2 个高优先级") +
      dataMetric("平均首响", "8 秒", "低于目标 12 秒") +
      dataMetric("知识命中率", "91%", "价格/接入类最高") +
      dataMetric("客户满意度", "96%", "来自 53 条反馈") +
      "</div>" +
      '<div class="jellyai-table">' +
      dataRow("企业版价格咨询", "价格政策", "自动回复", "高意向") +
      dataRow("如何绑定企业微信", "渠道接入", "AI 引导", "中意向") +
      dataRow("申请退款流程", "售后问题", "转人工", "风险") +
      dataRow("想看行业案例", "资料索取", "发送案例", "高意向") +
      "</div></div></div>" +
      serviceStaticModals() +
      "</section>";
  }

  var knowledgeModules = [
    { key: "quote", label: "报价知识库", desc: "报价规则、价格表、仓库价格、成本口径。", examples: "美国亚马逊仓库报价、费用、运费" },
    { key: "route-cargo", label: "航线 / 货运知识", desc: "航线、运输方式、时效、派送和渠道差异。", examples: "海运/空运/陆运、时效、渠道" },
    { key: "sales-script", label: "销售话术知识", desc: "销售沟通、异议处理、客户说服和转化话术。", examples: "怎么说服客户、如何回复异议" },
    { key: "customs-policy", label: "海关 / 政策知识", desc: "清关、关税、申报、各国政策和合规要求。", examples: "英国海关政策、申报、关税" },
    { key: "customer-feedback", label: "客户反馈 / 常见问题", desc: "客户反馈、FAQ、历史问题和服务复盘。", examples: "常见问题、客户反馈、案例" },
    { key: "risk-dangerous", label: "风险 / 危险品规则", desc: "危险品、敏感货、违禁品、赔付和风险规则。", examples: "危险品发英国、电池、液体、扣关" }
  ];

  function moduleMeta(key) {
    return knowledgeModules.find(function (module) { return module.key === key; }) || { key: "general", label: "通用知识库", desc: "未拆分模块的兼容知识库。", examples: "历史资料" };
  }

  function renderKnowledgeBaseCenter() {
    return '<section class="jellyai-demo-page jellyai-kb-demo-page" data-jellyai-kb-demo-root>' +
      '<header class="jellyai-demo-header"><div><div class="jellyai-demo-title">知识库</div><div class="jellyai-demo-subtitle">管理报价表和物流问答资料，为智能客服、智能报价和客户跟进提供数据支持。</div></div></header>' +
      '<div class="jellyai-demo-content jellyai-kb-demo-content">' +
      '<div class="jellyai-demo-panel jellyai-quote-upload-panel">' +
      '<div class="jellyai-demo-panel-head"><div><div class="jellyai-demo-panel-title">报价表上传</div><div class="jellyai-kb-muted">上传物流报价表、渠道价格表、费用表，用于后续智能报价和价格查询。</div></div><span class="jellyai-demo-status compact">已接入</span></div>' +
      '<div class="jellyai-quote-upload-body"><div><strong>报价资料后台</strong><span>支持维护渠道价格、仓库费用和物流报价表，演示版通过独立后台打开。</span></div><a class="jellyai-demo-action-btn" href="http://43.156.235.189:8081/admin/" target="_blank" rel="noreferrer">打开上传后台</a></div>' +
      '</div>' +
      '<div class="jellyai-demo-panel jellyai-quote-upload-panel">' +
      '<div class="jellyai-demo-panel-head"><div><div class="jellyai-demo-panel-title">物流知识问答库上传</div><div class="jellyai-kb-muted">上传物流问答资料、常见问题、客服话术和政策说明，用于后续智能客服回答。</div></div><span class="jellyai-demo-status compact">已接入</span></div>' +
      '<div class="jellyai-quote-upload-body"><div><strong>物流知识问答库后台</strong><span>支持维护客户常见问题、标准回复和物流知识资料，演示版通过独立后台打开。</span></div><a class="jellyai-demo-action-btn" href="http://43.156.235.189:8081/admin/" target="_blank" rel="noreferrer">打开上传后台</a></div>' +
      '</div>' +
      '</div></section>';
  }

  function renderTicketCenter() {
    return '<section class="jellyai-demo-page jellyai-ticket-page" data-jellyai-ticket-root>' +
      '<header class="jellyai-demo-header"><div><div class="jellyai-demo-title">工单反馈</div><div class="jellyai-demo-subtitle">从对话中提交错误反馈，查看技术人员处理状态，并补充问题描述。</div></div><button class="jellyai-demo-action-btn" type="button" data-jellyai-ticket-refresh>刷新</button></header>' +
      '<div class="jellyai-demo-content">' +
      '<div class="jellyai-ticket-toolbar"><button class="jellyai-demo-action-btn" type="button" data-jellyai-ticket-manual>新增工单</button><span class="jellyai-kb-muted">状态会和管理后台同步：待处理、处理中、已处理。</span></div>' +
      '<div class="jellyai-demo-panel"><div class="jellyai-demo-panel-head"><div><div class="jellyai-demo-panel-title">我的工单</div><div class="jellyai-kb-muted">按优先级和更新时间排序。</div></div></div><div data-jellyai-ticket-list><div class="jellyai-kb-empty">正在加载工单反馈...</div></div><div class="jellyai-kb-status" data-jellyai-ticket-status></div></div>' +
      '</div></section>';
  }

  function renderCustomerFollowup() {
    return '<section class="jellyai-demo-page">' +
      '<header class="jellyai-demo-header"><div><div class="jellyai-demo-title">客户跟进流程</div><div class="jellyai-demo-subtitle">真实客户跟进面板，展示智能客服自动沉淀的客户线索。</div></div><div class="jellyai-demo-status">真实同步中</div></header>' +
      '<div class="jellyai-demo-content">' +
      '<div class="jellyai-demo-grid">' +
      card("客户线索", '<span data-jellyai-followup-total>0</span>', "来自智能客服真实对话") +
      card("高意向客户", '<span data-jellyai-followup-high>0</span>', "已生成优先跟进建议") +
      card("风险/投诉", '<span data-jellyai-followup-risk>0</span>', "需要人工优先介入") +
      card("最近同步", '<span data-jellyai-followup-latest>暂无</span>', "按客户账号隔离") +
      "</div>" +
      '<div class="jellyai-demo-panel" data-jellyai-followup-root><div class="jellyai-demo-panel-head"><div class="jellyai-demo-panel-title">客户卡片</div><button class="jellyai-demo-inline-btn" type="button" data-jellyai-followup-refresh>刷新</button></div><div class="jellyai-followup-board" data-jellyai-followup-board><div class="jellyai-kb-empty">正在加载真实客户跟进数据...</div></div><div class="jellyai-kb-status" data-jellyai-followup-status></div></div>' +
      '</div></section>';
  }

  function card(label, value, note) {
    return '<div class="jellyai-demo-card"><div class="jellyai-demo-card-label">' +
      label +
      '</div><div class="jellyai-demo-card-value">' +
      value +
      '</div><div class="jellyai-demo-card-note">' +
      note +
      "</div></div>";
  }

  function knowledgeCard() {
    return '<a class="jellyai-demo-card jellyai-demo-config-card jellyai-kb-link-card" href="#/hermes/chat?demo=knowledge-base" data-jellyai-demo="knowledge-base"><div class="jellyai-demo-card-label">知识库</div><div class="jellyai-demo-card-value">进入配置</div><div class="jellyai-demo-card-note">按模块上传资料，智能客服回复前会自动检索。</div><div class="jellyai-demo-card-link">点击进入知识库</div></a>';
  }

  function wecomCard() {
    return '<label class="jellyai-demo-card jellyai-demo-config-card" for="jellyai-modal-toggle-wechat" onclick="document.getElementById(\'jellyai-modal-backdrop-wechat\').style.display=\'flex\'">' +
      '<div class="jellyai-demo-card-label">企业微信渠道</div>' +
      '<div class="jellyai-demo-card-value" data-jellyai-wecom-card-value>未绑定</div>' +
      '<div class="jellyai-demo-card-note" data-jellyai-wecom-card-note>绑定智能客服专用企微机器人，不影响频道 Hermes。</div>' +
      '<div class="jellyai-demo-card-link">点击绑定</div></label>';
  }

  function configCard(modal, label, value, note) {
    return '<label class="jellyai-demo-card jellyai-demo-config-card" for="jellyai-modal-toggle-' +
      modal +
      '" onclick="document.getElementById(\'jellyai-modal-backdrop-' +
      modal +
      '\').style.display=\'flex\'"><div class="jellyai-demo-card-label">' +
      label +
      '</div><div class="jellyai-demo-card-value">' +
      value +
      '</div><div class="jellyai-demo-card-note">' +
      note +
      '</div><div class="jellyai-demo-card-link">点击配置</div></label>';
  }

  function serviceAgent(name, status, channel, sessions, replyRate, intent) {
    return '<div class="jellyai-service-agent"><div class="jellyai-service-agent-head"><div><div class="jellyai-service-name">' +
      name +
      '</div><div class="jellyai-service-channel">' +
      channel +
      '</div></div><span class="jellyai-demo-chip">' +
      status +
      '</span></div><div class="jellyai-service-stats"><span>' +
      sessions +
      '</span><span>' +
      replyRate +
      '</span><span>' +
      intent +
      "</span></div></div>";
  }

  function runtimeMetric(label, value, note) {
    return '<div class="jellyai-runtime-metric"><div class="jellyai-demo-card-label">' +
      label +
      '</div><div class="jellyai-runtime-value">' +
      value +
      '</div><div class="jellyai-demo-card-note">' +
      note +
      "</div></div>";
  }

  function dataMetric(label, value, note) {
    return '<div class="jellyai-data-metric"><div class="jellyai-demo-card-label">' +
      label +
      '</div><div class="jellyai-runtime-value">' +
      value +
      '</div><div class="jellyai-demo-card-note">' +
      note +
      "</div></div>";
  }

  function dataRow(topic, category, action, intent) {
    return '<div class="jellyai-table-row"><span>' +
      topic +
      '</span><span>' +
      category +
      '</span><span>' +
      action +
      '</span><span>' +
      intent +
      "</span></div>";
  }

  function kv(key, value) {
    return '<div class="jellyai-demo-kv-row"><span class="jellyai-demo-kv-key">' +
      key +
      '</span><span class="jellyai-demo-kv-value">' +
      value +
      "</span></div>";
  }

  function lane(level, title, customers) {
    return '<div class="jellyai-demo-lane ' +
      level +
      '"><div class="jellyai-demo-lane-head"><span class="jellyai-demo-dot"></span>' +
      title +
      "</div>" +
      customers
        .map(function (customer) {
          return '<div class="jellyai-demo-customer"><div class="jellyai-demo-customer-name">' +
            customer[0] +
            '</div><div class="jellyai-demo-customer-meta">' +
            customer[1] +
            '</div><div class="jellyai-demo-customer-need">' +
            customer[2] +
            "</div></div>";
        })
        .join("") +
      "</div>";
  }

  function escapeHtml(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, function (char) {
      return {
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;"
      }[char];
    });
  }

  function apiBaseUrl() {
    return (localStorage.getItem("hermes_server_url") || "").replace(/\/+$/, "");
  }

  function apiHeaders(json) {
    var headers = {};
    var token = localStorage.getItem("hermes_api_key") || "";
    if (token) headers.Authorization = "Bearer " + token;
    if (json) headers["Content-Type"] = "application/json";
    return headers;
  }

  function jellyFetch(path, options) {
    options = options || {};
    options.headers = Object.assign(apiHeaders(options.json !== false && !(options.body instanceof FormData)), options.headers || {});
    return fetch(apiBaseUrl() + path, options).then(function (response) {
      var contentType = response.headers.get("content-type") || "";
      var parse = contentType.indexOf("application/json") >= 0 ? response.json() : response.text();
      return parse.then(function (data) {
        if (!response.ok) {
          var code = data && (data.code || data.error) ? (data.code || data.error) : "REQUEST_FAILED";
          throw new Error(code);
        }
        return data;
      });
    });
  }

  var ticketState = {
    items: [],
    selectedBubbles: [],
    selectionMode: false,
    editingTicketId: ""
  };
  var ticketStatusLabels = {
    pending: "待处理",
    processing: "处理中",
    resolved: "已处理"
  };

  function ticketStatus(message, type) {
    var node = document.querySelector("[data-jellyai-ticket-status]");
    if (!node) return;
    node.textContent = message || "";
    node.className = "jellyai-kb-status" + (type ? " " + type : "");
  }

  function formatTicketNumber(value) {
    var raw = String(value || "").replace(/\D/g, "");
    return raw ? raw.padStart(4, "0") : "0000";
  }

  function conversationFromBubble(bubble) {
    var message = bubble && bubble.closest ? bubble.closest(".message") : null;
    var role = message && message.classList.contains("user") ? "用户" : "JellyAI";
    var text = (bubble && bubble.innerText || "").replace(/\s+\n/g, "\n").trim();
    return text ? { role: role, content: text.slice(0, 5000), createdAt: new Date().toISOString() } : null;
  }

  function selectedConversation() {
    return ticketState.selectedBubbles.map(conversationFromBubble).filter(Boolean);
  }

  function updateTicketLauncherState() {
    var selectedCount = ticketState.selectedBubbles.length;
    Array.prototype.slice.call(document.querySelectorAll("[data-jellyai-ticket-submit]")).forEach(function (button) {
      button.disabled = selectedCount === 0;
      button.classList.toggle("disabled", selectedCount === 0);
      button.setAttribute("aria-disabled", selectedCount === 0 ? "true" : "false");
      button.textContent = selectedCount > 0 ? "提交到工单反馈（" + selectedCount + "）" : "提交到工单反馈";
    });
    Array.prototype.slice.call(document.querySelectorAll("[data-jellyai-ticket-cancel]")).forEach(function (button) {
      button.disabled = selectedCount === 0;
      button.classList.toggle("disabled", selectedCount === 0);
      button.setAttribute("aria-disabled", selectedCount === 0 ? "true" : "false");
    });
  }

  function setTicketSelectionMode(enabled) {
    ticketState.selectionMode = !!enabled;
    document.body && document.body.classList.toggle("jellyai-ticket-selecting", ticketState.selectionMode);
    var button = document.querySelector("[data-jellyai-ticket-select]");
    if (button) button.textContent = ticketState.selectionMode ? "结束选择" : "选择对话";
    updateTicketLauncherState();
  }

  function clearTicketSelection() {
    ticketState.selectedBubbles.forEach(function (bubble) {
      bubble.classList && bubble.classList.remove("jellyai-ticket-selected");
    });
    ticketState.selectedBubbles = [];
    updateTicketLauncherState();
  }

  function toggleTicketBubble(bubble) {
    if (!bubble) return;
    var index = ticketState.selectedBubbles.indexOf(bubble);
    if (index >= 0) {
      ticketState.selectedBubbles.splice(index, 1);
      bubble.classList.remove("jellyai-ticket-selected");
      updateTicketLauncherState();
      return;
    }
    ticketState.selectedBubbles.push(bubble);
    bubble.classList.add("jellyai-ticket-selected");
    updateTicketLauncherState();
  }

  function ticketModalHtml(ticket, conversation) {
    var title = ticket ? ticket.title : "对话错误反馈";
    var description = ticket ? ticket.description : "";
    var list = conversation || (ticket && Array.isArray(ticket.conversation) ? ticket.conversation : []);
    return '<div class="jellyai-ticket-modal-backdrop" data-jellyai-ticket-modal>' +
      '<form class="jellyai-ticket-modal" data-jellyai-ticket-form>' +
      '<div class="jellyai-ticket-modal-head"><div><strong>' + (ticket ? "编辑工单反馈" : "提交工单反馈") + '</strong><span>工单会同步到管理后台，技术人员处理后状态会回到这里。</span></div><button type="button" data-jellyai-ticket-close>×</button></div>' +
      '<label>标题<input name="title" value="' + escapeHtml(title) + '" required></label>' +
      '<label>补充描述<textarea name="description" rows="4" placeholder="请补充错误现象、期望结果或客户反馈。">' + escapeHtml(description) + '</textarea></label>' +
      '<div class="jellyai-ticket-preview"><strong>已选对话</strong><div>' + (list.length ? list.map(function (item) {
        return '<p><span>' + escapeHtml(item.role || "消息") + '</span>' + escapeHtml(item.content || "") + '</p>';
      }).join("") : '<p class="muted">未选择对话。请回到对话页选择消息后提交。</p>') + '</div></div>' +
      '<div class="jellyai-ticket-modal-actions"><button class="jellyai-demo-inline-btn" type="button" data-jellyai-ticket-close>取消</button><button class="jellyai-demo-action-btn" type="submit">' + (ticket ? "保存修改" : "提交工单") + '</button></div>' +
      '</form></div>';
  }

  function openTicketModal(ticket, conversationOverride) {
    closeTicketModal();
    var conversation = ticket ? (Array.isArray(ticket.conversation) ? ticket.conversation : []) : (Array.isArray(conversationOverride) ? conversationOverride : []);
    var wrapper = document.createElement("div");
    wrapper.innerHTML = ticketModalHtml(ticket, conversation);
    var modal = wrapper.firstElementChild;
    if (!modal) return;
    modal.dataset.ticketId = ticket ? ticket.id : "";
    modal.dataset.conversation = JSON.stringify(conversation);
    document.body.appendChild(modal);
  }

  function closeTicketModal() {
    Array.prototype.slice.call(document.querySelectorAll("[data-jellyai-ticket-modal]")).forEach(function (modal) {
      modal.remove();
    });
  }

  function saveTicketFromForm(form) {
    var modal = form.closest("[data-jellyai-ticket-modal]");
    var ticketId = modal && modal.dataset.ticketId || "";
    var conversation = [];
    try { conversation = JSON.parse(modal.dataset.conversation || "[]"); } catch {}
    var input = {
      title: form.elements.title.value.trim() || "对话错误反馈",
      description: form.elements.description.value.trim(),
      conversation: conversation,
      source: "JellyAI Web"
    };
    var path = ticketId ? "/api/jelly/cloud/tickets/" + encodeURIComponent(ticketId) : "/api/jelly/cloud/tickets";
    var method = ticketId ? "PATCH" : "POST";
    return jellyFetch(path, { method: method, body: JSON.stringify(input) }).then(function (saved) {
      var ticketNumber = formatTicketNumber(saved && (saved.ticket_number || saved.ticket_no));
      closeTicketModal();
      clearTicketSelection();
      setTicketSelectionMode(false);
      ticketStatus(ticketId ? "工单 #" + ticketNumber + " 已更新。" : "工单 #" + ticketNumber + " 已提交到管理后台。", "success");
      return loadTickets();
    }).catch(function (err) {
      window.alert("工单保存失败：" + err.message);
    });
  }

  function deleteTicket(ticketId, ticketNumber) {
    if (!ticketId) return;
    var label = ticketNumber ? "工单 #" + ticketNumber : "这个工单";
    if (!window.confirm("确认删除" + label + "？删除后管理后台也不会再显示这条工单。")) return;
    return jellyFetch("/api/jelly/cloud/tickets/" + encodeURIComponent(ticketId), { method: "DELETE" }).then(function () {
      ticketStatus(label + "已删除。", "success");
      return loadTickets();
    }).catch(function (err) {
      window.alert("工单删除失败：" + err.message);
    });
  }

  function loadTickets() {
    return jellyFetch("/api/jelly/cloud/tickets", { method: "GET", json: false }).then(function (items) {
      ticketState.items = Array.isArray(items) ? items : [];
      renderTickets();
      return ticketState.items;
    }).catch(function (err) {
      ticketState.items = [];
      renderTickets();
      ticketStatus("工单加载失败：" + err.message, "error");
    });
  }

  function renderTickets() {
    var list = document.querySelector("[data-jellyai-ticket-list]");
    if (!list) return;
    if (!ticketState.items.length) {
      list.innerHTML = '<div class="jellyai-kb-empty">暂无工单反馈。可以在对话页点击“提交到工单反馈”，或在这里新增工单。</div>';
      return;
    }
    list.innerHTML = '<div class="jellyai-ticket-list">' + ticketState.items.map(function (ticket) {
      var conversation = Array.isArray(ticket.conversation) ? ticket.conversation : [];
      var first = conversation[0] && conversation[0].content ? conversation[0].content : ticket.description;
      var ticketNumber = formatTicketNumber(ticket.ticket_number || ticket.ticket_no);
      return '<article class="jellyai-ticket-card">' +
        '<div class="jellyai-ticket-card-head"><div><span class="jellyai-ticket-number">工单号 #' + escapeHtml(ticketNumber) + '</span><strong>' + escapeHtml(ticket.title || "工单反馈") + '</strong><span>' + escapeHtml(new Date(ticket.updated_at || ticket.created_at).toLocaleString()) + '</span></div><span class="jellyai-ticket-status ' + escapeHtml(ticket.status || "pending") + '">' + escapeHtml(ticketStatusLabels[ticket.status] || ticket.status || "待处理") + '</span></div>' +
        '<p>' + escapeHtml(ticket.description || first || "未填写描述") + '</p>' +
        '<div class="jellyai-ticket-meta">优先级 ' + escapeHtml(ticket.priority || 100) + (ticket.admin_note ? " · 技术备注：" + escapeHtml(ticket.admin_note) : "") + '</div>' +
        '<div class="jellyai-ticket-actions"><button class="jellyai-demo-inline-btn" type="button" data-jellyai-ticket-edit="' + escapeHtml(ticket.id) + '">查看 / 编辑</button><button class="jellyai-demo-inline-btn danger" type="button" data-jellyai-ticket-delete="' + escapeHtml(ticket.id) + '" data-jellyai-ticket-number="' + escapeHtml(ticket.ticket_number || "") + '">删除</button></div>' +
      '</article>';
    }).join("") + '</div>';
  }

  function initTicketPage() {
    var root = document.querySelector("[data-jellyai-ticket-root]");
    if (!root) return false;
    if (root.dataset.jellyaiTicketReady === "1") return true;
    root.dataset.jellyaiTicketReady = "1";
    root.addEventListener("click", function (event) {
      var refresh = event.target.closest && event.target.closest("[data-jellyai-ticket-refresh]");
      var manual = event.target.closest && event.target.closest("[data-jellyai-ticket-manual]");
      var edit = event.target.closest && event.target.closest("[data-jellyai-ticket-edit]");
      var remove = event.target.closest && event.target.closest("[data-jellyai-ticket-delete]");
      if (refresh) {
        event.preventDefault();
        loadTickets();
      }
      if (manual) {
        event.preventDefault();
        openTicketModal(null);
      }
      if (edit) {
        event.preventDefault();
        openTicketModal(ticketState.items.find(function (item) { return item.id === edit.dataset.jellyaiTicketEdit; }));
      }
      if (remove) {
        event.preventDefault();
        deleteTicket(remove.dataset.jellyaiTicketDelete, remove.dataset.jellyaiTicketNumber);
      }
    });
    loadTickets();
    return true;
  }

  function ensureChatTicketLauncher() {
    if (!isChatRoute()) return;
    var entry = findMessageEntry();
    if (!entry) return;
    var root = findComposerRoot(entry);
    if (!root || root.querySelector("[data-jellyai-ticket-launcher]")) return;
    var bar = document.createElement("div");
    bar.className = "jellyai-ticket-launcher";
    bar.dataset.jellyaiTicketLauncher = "true";
    bar.innerHTML = '<button type="button" data-jellyai-ticket-select>选择对话</button><button type="button" data-jellyai-ticket-cancel disabled aria-disabled="true">取消选择</button><button type="button" data-jellyai-ticket-submit disabled aria-disabled="true">提交到工单反馈</button>';
    root.insertBefore(bar, root.firstChild);
    updateTicketLauncherState();
  }

  var wecomState = {
    channels: [],
    bindUrl: "",
    qrDataUrl: ""
  };

  function enabledWecomChannel() {
    return wecomState.channels.find(function (channel) { return channel.enabled !== false; }) || wecomState.channels[0] || null;
  }

  function wecomStatus(message, type) {
    var node = document.querySelector("[data-jellyai-wecom-status]");
    if (!node) return;
    node.textContent = message || "";
    node.className = "jellyai-kb-status" + (type ? " " + type : "");
  }

  function updateWecomCard() {
    var value = document.querySelector("[data-jellyai-wecom-card-value]");
    var note = document.querySelector("[data-jellyai-wecom-card-note]");
    var active = enabledWecomChannel();
    if (value) value.textContent = active ? "已绑定" : "未绑定";
    if (note) note.textContent = active
      ? active.name + " · " + (active.bot_configured ? "智能客服 Bot 已配置" : (active.webhook_key_prefix || "Webhook 已保存"))
      : "绑定智能客服专用企微机器人，不影响频道里的 Hermes 机器人。";
  }

  function renderWecomChannels() {
    updateWecomCard();
    var list = document.querySelector("[data-jellyai-wecom-list]");
    if (!list) return;
    if (!wecomState.channels.length) {
      list.innerHTML = '<div class="jellyai-kb-empty">暂无智能客服企业微信机器人。请填写 Bot ID 和 App Secret 绑定。</div>';
      return;
    }
    list.innerHTML = wecomState.channels.map(function (channel) {
      var detail = channel.bot_configured
        ? "Bot ID: " + (channel.bot_id_prefix || "已保存") + " · 智能客服专用"
        : (channel.webhook_key_prefix || "Webhook 已保存");
      return '<div class="jellyai-wecom-row"><div><strong>' + escapeHtml(channel.name || "智能客服企微机器人") + '</strong><small>' +
        escapeHtml((channel.enabled === false ? "已停用" : "启用中") + " · " + detail) +
        (channel.last_push_at ? '<br>最近推送：' + escapeHtml(new Date(channel.last_push_at).toLocaleString()) : "") +
        (channel.last_error ? '<br><span>' + escapeHtml(channel.last_error) + '</span>' : "") +
        '</small></div><div class="jellyai-wecom-actions">' +
        '<button type="button" class="jellyai-demo-inline-btn" data-jellyai-wecom-test="' + escapeHtml(channel.id) + '">测试发送</button>' +
        '<button type="button" class="jellyai-demo-inline-btn" data-jellyai-wecom-toggle="' + escapeHtml(channel.id) + '">' + (channel.enabled === false ? "启用" : "停用") + '</button>' +
        '<button type="button" class="jellyai-demo-inline-btn danger" data-jellyai-wecom-delete="' + escapeHtml(channel.id) + '">删除</button>' +
        '</div></div>';
    }).join("");
  }

  function loadWecomChannels() {
    return jellyFetch("/api/jelly/cloud/wecom/channels", { method: "GET", json: false })
      .then(function (channels) {
        wecomState.channels = Array.isArray(channels) ? channels : [];
        renderWecomChannels();
        return wecomState.channels;
      })
      .catch(function (err) {
        wecomState.channels = [];
        renderWecomChannels();
        wecomStatus("企业微信渠道加载失败：" + err.message, "error");
      });
  }

  function createWecomBindToken() {
    wecomStatus("正在生成绑定二维码...");
    return jellyFetch("/api/jelly/cloud/wecom/bind-tokens", { method: "POST", body: "{}" })
      .then(function (result) {
        wecomState.bindUrl = result.bindUrl || "";
        wecomState.qrDataUrl = result.qrDataUrl || "";
        var qr = document.querySelector("[data-jellyai-wecom-qr]");
        var url = document.querySelector("[data-jellyai-wecom-bind-url]");
        if (qr) qr.innerHTML = wecomState.qrDataUrl ? '<img src="' + escapeHtml(wecomState.qrDataUrl) + '" alt="企业微信绑定二维码">' : "";
        if (url) url.value = wecomState.bindUrl;
        wecomStatus("二维码已生成，30 分钟内有效。", "success");
      })
      .catch(function (err) {
        wecomStatus("二维码生成失败：" + err.message, "error");
      });
  }

  function bindWecomChannel(input) {
    wecomStatus("正在保存智能客服企业微信机器人...");
    return jellyFetch("/api/jelly/cloud/wecom/channels", {
      method: "POST",
      body: JSON.stringify(input)
    }).then(function () {
      return loadWecomChannels();
    }).then(function () {
      wecomStatus("智能客服企业微信机器人已绑定。", "success");
    }).catch(function (err) {
      wecomStatus("绑定失败：" + err.message, "error");
    });
  }

  function pushWecomMessage(content) {
    var channel = enabledWecomChannel();
    if (!channel) {
      wecomStatus("请先绑定智能客服企业微信机器人。", "error");
      return Promise.resolve(false);
    }
    return jellyFetch("/api/jelly/cloud/wecom/push", {
      method: "POST",
      body: JSON.stringify({
        channelId: channel.id,
        content: "**JellyAI 智能客服回复**\n> " + content.replace(/\n/g, "\n> ")
      })
    }).then(function () {
      wecomStatus("已推送到企业微信。", "success");
      return loadWecomChannels().then(function () { return true; });
    }).catch(function (err) {
      wecomStatus("企微推送失败：" + err.message, "error");
      return false;
    });
  }

  function initWecomChannelPanel() {
    var root = document.querySelector("[data-jellyai-wecom-root]");
    if (!root || root.dataset.jellyaiWecomReady === "1") return;
    root.dataset.jellyaiWecomReady = "1";
    root.addEventListener("click", function (event) {
      var qr = event.target.closest && event.target.closest("[data-jellyai-wecom-create-qr]");
      var copy = event.target.closest && event.target.closest("[data-jellyai-wecom-copy-url]");
      var test = event.target.closest && event.target.closest("[data-jellyai-wecom-test]");
      var toggle = event.target.closest && event.target.closest("[data-jellyai-wecom-toggle]");
      var remove = event.target.closest && event.target.closest("[data-jellyai-wecom-delete]");
      if (qr) {
        event.preventDefault();
        createWecomBindToken();
        return;
      }
      if (copy) {
        event.preventDefault();
        var input = root.querySelector("[data-jellyai-wecom-bind-url]");
        if (input && input.value) {
          input.select();
          navigator.clipboard && navigator.clipboard.writeText(input.value).catch(function () {});
          wecomStatus("绑定链接已复制。", "success");
        }
        return;
      }
      if (test) {
        event.preventDefault();
        wecomStatus("正在发送测试消息...");
        jellyFetch("/api/jelly/cloud/wecom/channels/" + encodeURIComponent(test.dataset.jellyaiWecomTest) + "/test", {
          method: "POST",
          body: "{}"
        }).then(loadWecomChannels).then(function () {
          wecomStatus("测试消息已发送到企业微信。", "success");
        }).catch(function (err) {
          wecomStatus("测试发送失败：" + err.message, "error");
        });
        return;
      }
      if (toggle) {
        event.preventDefault();
        var channel = wecomState.channels.find(function (item) { return item.id === toggle.dataset.jellyaiWecomToggle; });
        if (!channel) return;
        wecomStatus("正在更新渠道状态...");
        jellyFetch("/api/jelly/cloud/wecom/channels/" + encodeURIComponent(channel.id), {
          method: "PATCH",
          body: JSON.stringify({ enabled: channel.enabled === false })
        }).then(loadWecomChannels).then(function () {
          wecomStatus("渠道状态已更新。", "success");
        }).catch(function (err) {
          wecomStatus("更新失败：" + err.message, "error");
        });
        return;
      }
      if (remove) {
        event.preventDefault();
        if (!window.confirm("确定删除这个智能客服企业微信机器人吗？删除后将不能继续推送消息。")) return;
        wecomStatus("正在删除渠道...");
        jellyFetch("/api/jelly/cloud/wecom/channels/" + encodeURIComponent(remove.dataset.jellyaiWecomDelete), {
          method: "DELETE",
          body: "{}"
        }).then(loadWecomChannels).then(function () {
          wecomStatus("智能客服企业微信机器人已删除。", "success");
        }).catch(function (err) {
          wecomStatus("删除失败：" + err.message, "error");
        });
      }
    });
    root.addEventListener("submit", function (event) {
      var form = event.target.closest && event.target.closest("[data-jellyai-wecom-bind-form]");
      if (!form) return;
      event.preventDefault();
      var name = form.querySelector("input[name='name']");
      var botId = form.querySelector("input[name='botId']");
      var appSecret = form.querySelector("input[name='appSecret']");
      var webhookUrl = form.querySelector("input[name='webhookUrl']");
      bindWecomChannel({
        name: name && name.value.trim() ? name.value.trim() : "智能客服企微机器人",
        botId: botId ? botId.value.trim() : "",
        appSecret: appSecret ? appSecret.value.trim() : "",
        webhookUrl: webhookUrl ? webhookUrl.value.trim() : ""
      }).then(function () {
        if (botId) botId.value = "";
        if (appSecret) appSecret.value = "";
        if (webhookUrl) webhookUrl.value = "";
      });
    });
    renderWecomChannels();
    if (!wecomState.channels.length) loadWecomChannels();
  }

  var kbState = {
    bases: [],
    documents: [],
    selectedKbId: "",
    selectedModuleKey: ""
  };

  var kbDemoState = {
    search: "",
    editingId: "",
    rows: [
      { id: "qa-quote-rule", category: "报价规则", question: "美国亚马逊仓库怎么报价？", answer: "请提供目的仓、重量、体积、渠道要求，系统会根据报价表计算费用。", status: "已启用", updatedAt: "2026-06-15" },
      { id: "qa-route", category: "航线知识", question: "空运和海运有什么区别？", answer: "空运时效更快，适合高价值和紧急货物；海运成本更低，适合大批量货物。", status: "已启用", updatedAt: "2026-06-15" },
      { id: "qa-customs", category: "海关政策", question: "发英国需要注意哪些清关资料？", answer: "通常需要发票、装箱单、品名、申报价值和收件人信息，具体以渠道要求为准。", status: "已启用", updatedAt: "2026-06-15" },
      { id: "qa-service-script", category: "客服话术", question: "客户说价格太贵怎么办？", answer: "可以先确认客户的时效要求，再推荐不同价格和时效的渠道方案。", status: "已启用", updatedAt: "2026-06-15" },
      { id: "qa-risk", category: "风险规则", question: "电池可以发英国吗？", answer: "需要确认电池类型、功率、包装方式和渠道限制后再判断是否可以承运。", status: "已启用", updatedAt: "2026-06-15" }
    ]
  };

  var kbDemoCategories = ["报价规则", "航线知识", "海关政策", "客服话术", "风险规则"];

  function filteredKbDemoRows() {
    var keyword = kbDemoState.search.trim().toLowerCase();
    if (!keyword) return kbDemoState.rows;
    return kbDemoState.rows.filter(function (row) {
      return [row.category, row.question, row.answer, row.status].join(" ").toLowerCase().indexOf(keyword) !== -1;
    });
  }

  function renderKbDemoTable() {
    var container = document.querySelector("[data-jellyai-qa-table]");
    if (!container) return;
    var rows = filteredKbDemoRows();
    if (!rows.length) {
      container.innerHTML = '<div class="jellyai-kb-empty">没有匹配的问答。可以调整关键词，或点击“新增问答”添加演示数据。</div>';
      return;
    }
    container.innerHTML = '<div class="jellyai-qa-table-wrap"><table class="jellyai-qa-table"><thead><tr>' +
      '<th>分类</th><th>客户问题</th><th>标准回复</th><th>状态</th><th>更新时间</th><th>操作</th>' +
      '</tr></thead><tbody>' +
      rows.map(function (row) {
        return '<tr>' +
          '<td><span class="jellyai-qa-category">' + escapeHtml(row.category) + '</span></td>' +
          '<td>' + escapeHtml(row.question) + '</td>' +
          '<td>' + escapeHtml(row.answer) + '</td>' +
          '<td><span class="jellyai-qa-status">' + escapeHtml(row.status) + '</span></td>' +
          '<td>' + escapeHtml(row.updatedAt) + '</td>' +
          '<td><div class="jellyai-qa-actions"><button class="jellyai-demo-inline-btn" type="button" data-jellyai-qa-edit="' + escapeHtml(row.id) + '">编辑</button><button class="jellyai-demo-inline-btn danger" type="button" data-jellyai-qa-delete="' + escapeHtml(row.id) + '">删除</button></div></td>' +
          '</tr>';
      }).join("") +
      '</tbody></table></div>';
  }

  function openKbDemoEditor(row) {
    var modal = document.querySelector("[data-jellyai-qa-modal]");
    var form = document.querySelector("[data-jellyai-qa-form]");
    var title = document.querySelector("[data-jellyai-qa-modal-title]");
    if (!modal || !form) return;
    var category = row ? row.category : "";
    var isPresetCategory = kbDemoCategories.indexOf(category) !== -1;
    kbDemoState.editingId = row ? row.id : "";
    if (title) title.textContent = row ? "编辑问答" : "新增问答";
    form.elements.categorySelect.value = isPresetCategory ? category : "__custom__";
    form.elements.categoryCustom.value = isPresetCategory ? "" : category;
    form.elements.question.value = row ? row.question : "";
    form.elements.answer.value = row ? row.answer : "";
    form.elements.status.value = row ? row.status : "已启用";
    syncKbDemoCategoryCustom(form);
    modal.hidden = false;
  }

  function closeKbDemoEditor() {
    var modal = document.querySelector("[data-jellyai-qa-modal]");
    if (modal) modal.hidden = true;
  }

  function saveKbDemoEditor(form) {
    var selectedCategory = form.elements.categorySelect.value;
    var category = selectedCategory === "__custom__" ? form.elements.categoryCustom.value.trim() : selectedCategory;
    var question = form.elements.question.value.trim();
    var answer = form.elements.answer.value.trim();
    var status = form.elements.status.value || "已启用";
    if (!category || !question || !answer) {
      window.alert("请填写分类、客户问题和标准回复。");
      return;
    }
    var updatedAt = new Date().toISOString().slice(0, 10);
    if (kbDemoState.editingId) {
      kbDemoState.rows = kbDemoState.rows.map(function (row) {
        if (row.id !== kbDemoState.editingId) return row;
        return { id: row.id, category: category, question: question, answer: answer, status: status, updatedAt: updatedAt };
      });
    } else {
      kbDemoState.rows.unshift({ id: "qa-" + Date.now(), category: category, question: question, answer: answer, status: status, updatedAt: updatedAt });
    }
    closeKbDemoEditor();
    renderKbDemoTable();
  }

  function syncKbDemoCategoryCustom(form) {
    var custom = form && form.querySelector("[data-jellyai-qa-category-custom]");
    if (!custom || !form.elements.categorySelect) return;
    custom.hidden = form.elements.categorySelect.value !== "__custom__";
  }

  function initKbDemoPage() {
    var root = document.querySelector("[data-jellyai-kb-demo-root]");
    if (!root) return false;
    if (root.dataset.jellyaiKbDemoReady === "1") return true;
    root.dataset.jellyaiKbDemoReady = "1";
    var search = root.querySelector("[data-jellyai-qa-search]");
    if (search) {
      search.value = kbDemoState.search;
      search.addEventListener("input", function () {
        kbDemoState.search = search.value || "";
        renderKbDemoTable();
      });
    }
    root.addEventListener("click", function (event) {
      var add = event.target.closest && event.target.closest("[data-jellyai-qa-add]");
      var edit = event.target.closest && event.target.closest("[data-jellyai-qa-edit]");
      var remove = event.target.closest && event.target.closest("[data-jellyai-qa-delete]");
      var close = event.target.closest && event.target.closest("[data-jellyai-qa-close]");
      var importExcel = event.target.closest && event.target.closest("[data-jellyai-qa-import]");
      if (add) {
        event.preventDefault();
        openKbDemoEditor(null);
      }
      if (edit) {
        event.preventDefault();
        openKbDemoEditor(kbDemoState.rows.find(function (row) { return row.id === edit.dataset.jellyaiQaEdit; }));
      }
      if (remove) {
        event.preventDefault();
        if (!window.confirm("确定删除这条问答吗？")) return;
        kbDemoState.rows = kbDemoState.rows.filter(function (row) { return row.id !== remove.dataset.jellyaiQaDelete; });
        renderKbDemoTable();
      }
      if (close) {
        event.preventDefault();
        closeKbDemoEditor();
      }
      if (importExcel) {
        event.preventDefault();
        window.alert("演示版本暂未接入真实导入功能。");
      }
    });
    root.addEventListener("change", function (event) {
      var categorySelect = event.target.closest && event.target.closest("[data-jellyai-qa-category-select]");
      if (!categorySelect) return;
      syncKbDemoCategoryCustom(categorySelect.form);
    });
    root.addEventListener("submit", function (event) {
      var form = event.target.closest && event.target.closest("[data-jellyai-qa-form]");
      if (!form) return;
      event.preventDefault();
      saveKbDemoEditor(form);
    });
    renderKbDemoTable();
    return true;
  }

  function kbStatus(message, type) {
    var node = document.querySelector("[data-jellyai-kb-status]");
    if (!node) return;
    node.textContent = message || "";
    node.className = "jellyai-kb-status" + (type ? " " + type : "");
  }

  function selectedKnowledgeBase() {
    var exact = kbState.bases.find(function (base) { return base.id === kbState.selectedKbId; });
    if (exact) return exact;
    var scoped = scopedKnowledgeBases();
    return scoped[0] || kbState.bases[0] || null;
  }

  function preferredKnowledgeBase() {
    var scoped = scopedKnowledgeBases();
    var pool = scoped.length ? scoped : kbState.bases;
    var enabled = pool.filter(function (base) { return base.enabled !== false; });
    return enabled.find(function (base) { return Number(base.chunk_count || 0) > 0; }) ||
      pool.find(function (base) { return Number(base.chunk_count || 0) > 0; }) ||
      enabled[0] ||
      pool[0] ||
      null;
  }

  function scopedKnowledgeBases() {
    var root = document.querySelector("[data-jellyai-kb-root]");
    if (!document.querySelector("[data-jellyai-kb-modules]")) return kbState.bases;
    var moduleKey = (root && root.dataset.jellyaiSelectedModule) || kbState.selectedModuleKey || "";
    if (!moduleKey) return kbState.bases;
    return kbState.bases.filter(function (base) { return (base.module_key || "general") === moduleKey; });
  }

  function renderKnowledgeModules() {
    var container = document.querySelector("[data-jellyai-kb-modules]");
    if (!container) return;
    var totals = {};
    kbState.bases.forEach(function (base) {
      var key = base.module_key || "general";
      totals[key] = totals[key] || { documents: 0, chunks: 0, bases: 0 };
      totals[key].documents += Number(base.document_count || 0);
      totals[key].chunks += Number(base.chunk_count || 0);
      totals[key].bases += 1;
    });
    container.innerHTML = knowledgeModules.map(function (module) {
      var total = totals[module.key] || { documents: 0, chunks: 0, bases: 0 };
      var active = kbState.selectedModuleKey === module.key;
      return '<button type="button" class="jellyai-kb-module-card' + (active ? " active" : "") + '" data-jellyai-kb-module="' + escapeHtml(module.key) + '">' +
        '<span class="jellyai-kb-module-name">' + escapeHtml(module.label) + '</span>' +
        '<span class="jellyai-kb-module-desc">' + escapeHtml(module.desc) + '</span>' +
        '<span class="jellyai-kb-module-meta">' + total.bases + ' 个库 · ' + total.documents + ' 个文档 · ' + total.chunks + ' 个切片</span>' +
        '<em>' + escapeHtml(module.examples) + '</em>' +
        '</button>';
    }).join("");
    var title = document.querySelector("[data-jellyai-kb-module-title]");
    var desc = document.querySelector("[data-jellyai-kb-module-desc]");
    var quoteTable = document.querySelector("[data-jellyai-kb-quote-table]");
    var meta = moduleMeta(kbState.selectedModuleKey);
    if (title) title.textContent = kbState.selectedModuleKey ? meta.label : "选择模块";
    if (desc) desc.textContent = kbState.selectedModuleKey ? meta.desc : "点击上方模块后，可创建知识库并上传 txt、md、pdf、docx。";
    if (quoteTable) quoteTable.hidden = kbState.selectedModuleKey !== "quote";
  }

  function renderKnowledgeBases() {
    var list = document.querySelector("[data-jellyai-kb-list]");
    var selected = document.querySelector("[data-jellyai-kb-selected]");
    var docs = document.querySelector("[data-jellyai-kb-docs]");
    var summaryDocs = document.querySelector("[data-jellyai-kb-summary-docs]");
    var summaryNote = document.querySelector("[data-jellyai-kb-summary-note]");
    if (!list || !selected || !docs) return;
    renderKnowledgeModules();
    var visibleBases = scopedKnowledgeBases();
    if (!kbState.bases.length) {
      list.innerHTML = '<div class="jellyai-kb-empty">暂无知识库，请先创建。</div>';
      selected.innerHTML = '<div class="jellyai-kb-empty">创建知识库后可上传 txt、md、pdf、docx 文档。</div>';
      docs.innerHTML = "";
      if (summaryDocs) summaryDocs.textContent = "0 个文档";
      if (summaryNote) summaryNote.textContent = "暂无知识库。";
      return;
    }
    if (!visibleBases.length) {
      var currentModule = moduleMeta(kbState.selectedModuleKey);
      list.innerHTML = '<div class="jellyai-kb-empty">当前模块暂无知识库。</div>';
      selected.innerHTML = '<div class="jellyai-kb-empty">创建「' + escapeHtml(currentModule.label) + '」后可上传该模块资料。</div>';
      docs.innerHTML = "";
      if (summaryDocs) summaryDocs.textContent = String(kbState.bases.reduce(function (sum, base) { return sum + Number(base.document_count || 0); }, 0)) + " 个文档";
      if (summaryNote) summaryNote.textContent = "智能客服会按问题自动选择模块检索。";
      return;
    }

    if (!kbState.selectedKbId || !visibleBases.some(function (base) { return base.id === kbState.selectedKbId; })) {
      var preferred = preferredKnowledgeBase();
      kbState.selectedKbId = preferred ? preferred.id : visibleBases[0].id;
    }
    var active = selectedKnowledgeBase();
    list.innerHTML = visibleBases.map(function (base) {
      var isActive = base.id === kbState.selectedKbId;
      return '<button type="button" class="jellyai-kb-item' + (isActive ? " active" : "") + '" data-jellyai-kb-select="' + escapeHtml(base.id) + '">' +
        '<span><strong>' + escapeHtml(base.name) + '</strong><small>' + escapeHtml((base.document_count || 0) + " 个文档 · " + (base.chunk_count || 0) + " 个切片") + '</small></span>' +
        '<em>' + (base.enabled === false ? "停用" : "启用") + '</em>' +
        '</button>';
    }).join("");

    selected.innerHTML = '<div><div class="jellyai-kb-title">' + escapeHtml(active.name) + '</div><div class="jellyai-kb-muted">' +
      escapeHtml(active.description || "智能客服会在对应模块命中时优先检索这个知识库。") +
      '</div></div><button type="button" class="jellyai-demo-inline-btn" data-jellyai-kb-toggle="' + escapeHtml(active.id) + '">' +
      (active.enabled === false ? "启用知识库" : "停用知识库") +
      '</button>';
    if (summaryDocs) summaryDocs.textContent = String(kbState.bases.reduce(function (sum, base) { return sum + Number(base.document_count || 0); }, 0)) + " 个文档";
    if (summaryNote) summaryNote.textContent = "当前选中：" + active.name + "，共 " + Number(active.chunk_count || 0) + " 个切片。";
  }

  function renderKnowledgeDocuments() {
    var docs = document.querySelector("[data-jellyai-kb-docs]");
    if (!docs) return;
    if (!selectedKnowledgeBase()) {
      docs.innerHTML = "";
      return;
    }
    if (!kbState.documents.length) {
      docs.innerHTML = '<div class="jellyai-kb-empty">暂无文档。上传后会自动解析、切片并索引。</div>';
      return;
    }
    docs.innerHTML = '<div class="jellyai-kb-doc-table">' +
      kbState.documents.map(function (doc) {
        return '<div class="jellyai-kb-doc-row"><div><strong>' + escapeHtml(doc.filename) + '</strong><small>' +
          escapeHtml("状态：" + (doc.status || "unknown") + " · 切片：" + (doc.chunk_count || 0)) +
          (doc.error_message ? '<br><span>' + escapeHtml(doc.error_message) + '</span>' : "") +
          '</small></div><div class="jellyai-kb-doc-actions">' +
          '<button type="button" class="jellyai-demo-inline-btn" data-jellyai-kb-reindex="' + escapeHtml(doc.id) + '">重新索引</button>' +
          '<button type="button" class="jellyai-demo-inline-btn danger" data-jellyai-kb-delete="' + escapeHtml(doc.id) + '">删除</button>' +
          '</div></div>';
      }).join("") +
      '</div>';
  }

  function loadKnowledgeDocuments() {
    var kb = selectedKnowledgeBase();
    if (!kb) {
      kbState.documents = [];
      renderKnowledgeDocuments();
      return Promise.resolve();
    }
    return jellyFetch("/api/jelly/cloud/knowledge-bases/" + encodeURIComponent(kb.id) + "/documents", { method: "GET", json: false })
      .then(function (documents) {
        kbState.documents = Array.isArray(documents) ? documents : [];
        renderKnowledgeDocuments();
      });
  }

  function loadKnowledgeBases() {
    kbStatus("正在加载知识库...");
    return jellyFetch("/api/jelly/cloud/knowledge-bases", { method: "GET", json: false })
      .then(function (bases) {
        kbState.bases = Array.isArray(bases) ? bases : [];
        renderKnowledgeBases();
        return loadKnowledgeDocuments();
      })
      .then(function () {
        kbStatus("知识库已同步。", "success");
      })
      .catch(function (err) {
        renderKnowledgeBases();
        kbStatus("知识库加载失败：" + err.message, "error");
      });
  }

  function openKnowledgeModule(moduleKey) {
    kbState.selectedModuleKey = moduleKey || "";
    var rootNode = document.querySelector("[data-jellyai-kb-root]");
    if (rootNode) rootNode.dataset.jellyaiSelectedModule = kbState.selectedModuleKey;
    var modal = document.querySelector("[data-jellyai-kb-modal]");
    if (modal) {
      modal.hidden = false;
      modal.classList.add("open");
    }
    kbState.selectedKbId = "";
    kbState.documents = [];
    renderKnowledgeBases();
    loadKnowledgeDocuments().catch(function (err) { kbStatus("文档加载失败：" + err.message, "error"); });
  }

  function closeKnowledgeModule() {
    var modal = document.querySelector("[data-jellyai-kb-modal]");
    if (modal) {
      modal.classList.remove("open");
      modal.hidden = true;
    }
  }

  function initCustomerKnowledgePage() {
    if (initKbDemoPage()) return;
    var root = document.querySelector("[data-jellyai-kb-root]");
    if (!root) {
      renderKnowledgeModules();
      return;
    }
    var eventRoot = root.closest(".jellyai-demo-page") || root;
    if (eventRoot.dataset.jellyaiKbReady === "1") return;
    eventRoot.dataset.jellyaiKbReady = "1";
    eventRoot.addEventListener("click", function (event) {
      var select = event.target.closest && event.target.closest("[data-jellyai-kb-select]");
      var moduleSelect = event.target.closest && event.target.closest("[data-jellyai-kb-module]");
      var modalClose = event.target.closest && event.target.closest("[data-jellyai-kb-modal-close]");
      var toggle = event.target.closest && event.target.closest("[data-jellyai-kb-toggle]");
      var refresh = event.target.closest && event.target.closest("[data-jellyai-kb-refresh]");
      var reindex = event.target.closest && event.target.closest("[data-jellyai-kb-reindex]");
      var remove = event.target.closest && event.target.closest("[data-jellyai-kb-delete]");
      if (moduleSelect) {
        event.preventDefault();
        openKnowledgeModule(moduleSelect.dataset.jellyaiKbModule || "quote");
        return;
      }
      if (modalClose) {
        event.preventDefault();
        closeKnowledgeModule();
        return;
      }
      if (select) {
        kbState.selectedKbId = select.dataset.jellyaiKbSelect;
        kbState.documents = [];
        renderKnowledgeBases();
        loadKnowledgeDocuments().catch(function (err) { kbStatus("文档加载失败：" + err.message, "error"); });
      }
      if (refresh) loadKnowledgeBases();
      if (toggle) {
        var kb = selectedKnowledgeBase();
        if (!kb) return;
        kbStatus("正在更新知识库状态...");
        jellyFetch("/api/jelly/cloud/knowledge-bases/" + encodeURIComponent(kb.id), {
          method: "PATCH",
          body: JSON.stringify({ enabled: kb.enabled === false })
        }).then(loadKnowledgeBases).catch(function (err) { kbStatus("更新失败：" + err.message, "error"); });
      }
      if (reindex) {
        kbStatus("正在重新索引文档...");
        jellyFetch("/api/jelly/cloud/documents/" + encodeURIComponent(reindex.dataset.jellyaiKbReindex) + "/reindex", { method: "POST", body: "{}" })
          .then(loadKnowledgeDocuments)
          .then(function () { kbStatus("重新索引完成。", "success"); })
          .catch(function (err) { kbStatus("重新索引失败：" + err.message, "error"); });
      }
      if (remove) {
        if (!window.confirm("确定删除这个文档吗？删除后不会再被智能客服检索。")) return;
        kbStatus("正在删除文档...");
        jellyFetch("/api/jelly/cloud/documents/" + encodeURIComponent(remove.dataset.jellyaiKbDelete), { method: "DELETE", body: "{}" })
          .then(loadKnowledgeBases)
          .then(function () { kbStatus("文档已删除。", "success"); })
          .catch(function (err) { kbStatus("删除失败：" + err.message, "error"); });
      }
    });
    eventRoot.addEventListener("submit", function (event) {
      var create = event.target.closest && event.target.closest("[data-jellyai-kb-create]");
      var upload = event.target.closest && event.target.closest("[data-jellyai-kb-upload]");
      if (create) {
        event.preventDefault();
        var input = create.querySelector("input[name='name']");
        var currentModule = moduleMeta(kbState.selectedModuleKey);
        var name = input && input.value.trim() ? input.value.trim() : currentModule.label;
        kbStatus("正在创建知识库...");
        jellyFetch("/api/jelly/cloud/knowledge-bases", {
          method: "POST",
          body: JSON.stringify({ name: name, moduleKey: currentModule.key, description: currentModule.desc, enabled: true })
        }).then(function (created) {
          if (input) input.value = "";
          kbState.selectedKbId = created && created.id ? created.id : "";
          return loadKnowledgeBases();
        }).then(function () {
          kbStatus("知识库已创建。", "success");
        }).catch(function (err) {
          kbStatus("创建失败：" + err.message, "error");
        });
      }
      if (upload) {
        event.preventDefault();
        var kb = selectedKnowledgeBase();
        var fileInput = upload.querySelector("input[type='file']");
        var file = fileInput && fileInput.files ? fileInput.files[0] : null;
        if (!kb) {
          kbStatus("请先选择知识库。", "error");
          return;
        }
        if (!file) {
          kbStatus("请选择 txt、md、pdf 或 docx 文件。", "error");
          return;
        }
        var formData = new FormData();
        formData.append("file", file);
        kbStatus("正在上传并索引：" + file.name);
        jellyFetch("/api/jelly/cloud/knowledge-bases/" + encodeURIComponent(kb.id) + "/documents", {
          method: "POST",
          body: formData,
          json: false
        }).then(function () {
          if (fileInput) fileInput.value = "";
          return loadKnowledgeBases();
        }).then(function () {
          kbStatus("文档已上传并完成索引。", "success");
        }).catch(function (err) {
          kbStatus("上传失败：" + err.message, "error");
        });
      }
    });
    loadKnowledgeBases();
  }

  var csState = {
    messages: [
      {
        role: "assistant",
        content: "智能客服已连接。你可以先上传知识库文档，再输入客户问题；系统会先检索知识库，再生成回复。",
        sources: []
      }
    ],
    busy: false
  };

  function csStatus(message, type) {
    var node = document.querySelector("[data-jellyai-cs-status]");
    if (!node) return;
    node.textContent = message || "";
    node.className = "jellyai-kb-status" + (type ? " " + type : "");
  }

  function sourceList(sources) {
    if (!sources || !sources.length) return '<div class="jellyai-cs-sources empty">未命中知识库，已转人工确认。</div>';
    return '<div class="jellyai-cs-sources">' + sources.map(function (source, index) {
      var module = moduleMeta(source.module_key || "general");
      return '<div class="jellyai-cs-source"><strong>知识来源 ' + (index + 1) + ' · ' + escapeHtml(module.label) + ' · ' + escapeHtml(source.filename || "知识库") + '</strong><span>' +
        escapeHtml(String(source.content || "").slice(0, 180)) +
        '</span></div>';
    }).join("") + '</div>';
  }

  function renderCustomerServiceMessages() {
    var list = document.querySelector("[data-jellyai-cs-messages]");
    if (!list) return;
    list.innerHTML = csState.messages.map(function (message) {
      return '<div class="jellyai-cs-message ' + escapeHtml(message.role) + '">' +
        '<div class="jellyai-cs-bubble"><div class="jellyai-cs-role">' + (message.role === "user" ? "客户" : "JellyAI 客服") + '</div>' +
        '<div class="jellyai-cs-text">' + escapeHtml(message.content).replace(/\n/g, "<br>") + '</div>' +
        (message.role === "assistant" ? sourceList(message.sources) : "") +
        '</div></div>';
    }).join("");
    list.scrollTop = list.scrollHeight;
  }

  function initCustomerServiceChatPage() {
    var root = document.querySelector("[data-jellyai-cs-root]");
    if (!root || root.dataset.jellyaiCsReady === "1") return;
    root.dataset.jellyaiCsReady = "1";
    renderCustomerServiceMessages();
    initWecomChannelPanel();
    loadWecomChannels();
    root.addEventListener("submit", function (event) {
      var form = event.target.closest && event.target.closest("[data-jellyai-cs-form]");
      if (!form) return;
      event.preventDefault();
      if (csState.busy) return;
      var textarea = form.querySelector("textarea[name='message']");
      var message = textarea ? textarea.value.trim() : "";
      if (!message) {
        csStatus("请输入客户问题。", "error");
        return;
      }
      csState.messages.push({ role: "user", content: message, sources: [] });
      renderCustomerServiceMessages();
      if (textarea) textarea.value = "";
      csState.busy = true;
      csStatus("正在判断问题模块，检索对应知识库并生成回复...");
      var shouldPushWecom = !!(form.querySelector("input[name='sendWecom']") && form.querySelector("input[name='sendWecom']").checked);
      jellyFetch("/api/jelly/cloud/customer-service/chat", {
        method: "POST",
        body: JSON.stringify({ message: message })
      }).then(function (result) {
        var reply = result.reply || "不确定，需要人工确认。";
        csState.messages.push({
          role: "assistant",
          content: reply,
          sources: result.sources || []
        });
        renderCustomerServiceMessages();
        if (shouldPushWecom) {
          return pushWecomMessage(reply).then(function (pushed) {
            csStatus(pushed ? "已回复，已推送企业微信，并同步到客户跟进。" : "已回复，但企业微信未推送；客户跟进已同步。", pushed ? "success" : "error");
          });
        }
        csStatus("已回复，并同步到客户跟进。", "success");
      }).catch(function (err) {
        var fallback = err.message === "INSUFFICIENT_CREDITS"
          ? "积分不足，请联系管理员充值。"
          : err.message === "SKILL_NOT_ENTITLED"
            ? "当前账号未开通智能客服，请联系管理员开通。"
            : "智能客服暂时无法连接，请稍后重试或转人工确认。";
        csState.messages.push({ role: "assistant", content: fallback, sources: [] });
        renderCustomerServiceMessages();
        csStatus("智能客服请求失败：" + err.message, "error");
      }).finally(function () {
        csState.busy = false;
      });
    });
  }

  function intentLabel(level) {
    return {
      high: "高意向",
      medium: "中意向",
      low: "待培育",
      risk: "风险"
    }[level] || "未判断";
  }

  function followupStatus(message, type) {
    var node = document.querySelector("[data-jellyai-followup-status]");
    if (!node) return;
    node.textContent = message || "";
    node.className = "jellyai-kb-status" + (type ? " " + type : "");
  }

  function updateFollowupStats(leads) {
    var total = document.querySelector("[data-jellyai-followup-total]");
    var high = document.querySelector("[data-jellyai-followup-high]");
    var risk = document.querySelector("[data-jellyai-followup-risk]");
    var latest = document.querySelector("[data-jellyai-followup-latest]");
    if (total) total.textContent = String(leads.length);
    if (high) high.textContent = String(leads.filter(function (lead) { return lead.intent_level === "high"; }).length);
    if (risk) risk.textContent = String(leads.filter(function (lead) { return lead.intent_level === "risk"; }).length);
    if (latest) latest.textContent = leads[0] && leads[0].last_contact_at ? new Date(leads[0].last_contact_at).toLocaleString() : "暂无";
  }

  function renderFollowupLeads(leads) {
    var board = document.querySelector("[data-jellyai-followup-board]");
    if (!board) return;
    if (!leads.length) {
      board.innerHTML = '<div class="jellyai-kb-empty">暂无客户卡片。请先在智能客服里完成一次问答。</div>';
      return;
    }
    board.innerHTML = leads.map(function (lead) {
      return '<div class="jellyai-followup-card ' + escapeHtml(lead.intent_level || "low") + '">' +
        '<div class="jellyai-followup-card-head"><div><strong>' + escapeHtml(lead.display_name || "网页访客") + '</strong><small>' +
        escapeHtml(lead.demand_type || "其他") + ' · ' + escapeHtml(lead.last_contact_at ? new Date(lead.last_contact_at).toLocaleString() : "未记录时间") +
        '</small></div><span>' + escapeHtml(intentLabel(lead.intent_level)) + '</span></div>' +
        '<div class="jellyai-followup-section"><em>客户需求</em><p>' + escapeHtml(lead.demand_summary || lead.latest_message || "暂无总结") + '</p></div>' +
        '<div class="jellyai-followup-section"><em>最近问题</em><p>' + escapeHtml(lead.latest_message || "暂无") + '</p></div>' +
        '<div class="jellyai-followup-section"><em>跟进建议</em><p>' + escapeHtml(lead.followup_suggestion || "继续观察客户后续咨询。") + '</p></div>' +
        '</div>';
    }).join("");
  }

  function loadCustomerFollowup() {
    followupStatus("正在加载真实客户跟进数据...");
    return jellyFetch("/api/jelly/cloud/customer-followup/leads", { method: "GET", json: false })
      .then(function (leads) {
        leads = Array.isArray(leads) ? leads : [];
        updateFollowupStats(leads);
        renderFollowupLeads(leads);
        followupStatus("客户跟进已同步。", "success");
      })
      .catch(function (err) {
        updateFollowupStats([]);
        renderFollowupLeads([]);
        followupStatus("客户跟进加载失败：" + err.message, "error");
      });
  }

  function initCustomerFollowupPage() {
    var root = document.querySelector("[data-jellyai-followup-root]");
    if (!root || root.dataset.jellyaiFollowupReady === "1") return;
    root.dataset.jellyaiFollowupReady = "1";
    root.addEventListener("click", function (event) {
      var refresh = event.target.closest && event.target.closest("[data-jellyai-followup-refresh]");
      if (refresh) loadCustomerFollowup();
    });
    loadCustomerFollowup();
  }

  function serviceStaticModals() {
    return staticModal("wechat") +
      staticModal("knowledge") +
      staticModal("reply") +
      staticModal("intent") +
      staticModal("service-flow");
  }

  function staticModal(type) {
    var id = "jellyai-modal-toggle-" + type;
    return '<input class="jellyai-modal-toggle" type="checkbox" id="' +
      id +
      '"><div class="jellyai-modal-backdrop jellyai-modal-static" id="jellyai-modal-backdrop-' +
      type +
      '">' +
      modalContent(type, id) +
      "</div>";
  }

  function openDemoModal(type) {
    closeDemoModal();
    var modal = document.createElement("div");
    modal.className = "jellyai-modal-backdrop";
    modal.dataset.jellyaiModalBackdrop = "true";
    modal.innerHTML = modalContent(type);
    document.body.appendChild(modal);
    var input = modal.querySelector(".jellyai-upload-input");
    if (input) input.focus();
  }

  function closeDemoModal() {
    var existing = document.querySelector(".jellyai-modal-backdrop");
    if (existing) existing.remove();
  }

  function modalContent(type, toggleId) {
    var map = {
      wechat: {
        title: "绑定智能客服企业微信机器人",
        body: '<div class="jellyai-modal-form jellyai-wecom-bind" data-jellyai-wecom-root>' +
          '<div class="jellyai-wecom-help"><strong>绑定说明</strong><span>这里绑定的是智能客服专用企业微信机器人，回复走知识库 RAG 和客户跟进；「频道」里的 WeCom 仍然是 Hermes 内部助手，用于报价、询价和执行任务。</span></div>' +
          '<form class="jellyai-wecom-direct-form jellyai-wecom-cs-form" data-jellyai-wecom-bind-form>' +
          '<label class="jellyai-modal-field"><span>机器人名称</span><input type="text" name="name" value="智能客服企微机器人"></label>' +
          '<label class="jellyai-modal-field"><span>Bot ID</span><input type="text" name="botId" placeholder="企业微信智能机器人 Bot ID"></label>' +
          '<label class="jellyai-modal-field"><span>App Secret</span><input type="password" name="appSecret" placeholder="企业微信智能机器人 Secret"></label>' +
          '<label class="jellyai-modal-field"><span>企业微信机器人 Webhook（可选，用于主动推送测试）</span><input type="url" name="webhookUrl" placeholder="https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=..."></label>' +
          '<button type="submit" class="jellyai-demo-action-btn">保存智能客服机器人</button></form>' +
          '<div class="jellyai-wecom-list" data-jellyai-wecom-list></div><div class="jellyai-kb-status" data-jellyai-wecom-status></div></div>',
        primary: "完成"
      },
      knowledge: {
        title: "知识库配置",
        body: '<div class="jellyai-modal-form">' +
          '<div class="jellyai-upload-box"><input class="jellyai-upload-input" type="file" multiple accept=".pdf,.doc,.docx,.md,.txt,.xlsx,.csv" onchange="window.JellyAIDemoUploadChange&&window.JellyAIDemoUploadChange(this)"><div class="jellyai-upload-title">上传规定格式文档</div><div class="jellyai-upload-desc">支持 PDF、Word、Markdown、TXT、Excel、CSV。上传后用于智能客服检索与生成回复。</div></div>' +
          '<div class="jellyai-upload-list"><div>product_faq.pdf <span>已解析</span></div><div>price_policy.docx <span>已启用</span></div><div>wechat_setup.md <span>待更新</span></div></div>' +
          field("知识库命中规则", "优先匹配最新版本文档") +
          field("低置信度处理", "转人工确认后再回复") +
          '<div class="jellyai-modal-state">配置未保存</div></div>',
        primary: "保存配置"
      },
      reply: {
        title: "回复策略配置",
        body: '<div class="jellyai-modal-form">' +
          option("自动优先", "常见咨询由 AI 自动回复，风险场景转人工。", true) +
          option("人工审核", "AI 生成建议回复，客服确认后发送。", false) +
          option("仅辅助总结", "AI 只总结客户问题，不自动发送消息。", false) +
          field("转人工关键词", "退款、投诉、合同、发票异常、无法登录") +
          field("回复口吻", "专业、简洁、主动给下一步") +
          '<div class="jellyai-modal-state">当前策略：自动优先</div></div>',
        primary: "保存策略"
      },
      intent: {
        title: "意向标记配置",
        body: '<div class="jellyai-modal-form">' +
          option("高意向", "询价、试用、合同、预算、上线时间明确。", true) +
          option("中意向", "对比方案、了解功能、需要资料。", true) +
          option("待培育", "只做初步咨询，暂未明确采购计划。", true) +
          option("风险咨询", "退款、投诉、负面情绪、合规问题。", true) +
          field("同步目标", "客户跟进流程 · 客户卡片") +
          '<div class="jellyai-modal-state">意向识别已开启</div></div>',
        primary: "保存标记"
      },
      "service-flow": {
        title: "智能客服流程",
        body: '<div class="jellyai-modal-flow">' +
          flowSteps([
            "管理员配置客服",
            "绑定微信渠道",
            "客户发来消息",
            "系统接收消息",
            "AI 判断问题类型",
            "调用知识库",
            "生成回复",
            "自动发送给客户",
            "记录聊天内容",
            "识别客户意向",
            "同步到客户跟进面板"
          ]) +
          '</div><div class="jellyai-modal-hint">这是演示流程说明。真实版本可以把每一步接入消息队列、知识库检索、发送回调和客户跟进系统。</div>',
        primary: "知道了"
      }
    };
    var modal = map[type] || map["service-flow"];
    var closeControl = toggleId
      ? '<label class="jellyai-modal-close" for="' + toggleId + '" onclick="this.closest(\'.jellyai-modal-backdrop\').style.display=\'none\'" aria-label="关闭">×</label>'
      : '<button type="button" class="jellyai-modal-close" data-jellyai-close="true" onclick="window.JellyAIDemoCloseModal&&window.JellyAIDemoCloseModal()" aria-label="关闭">×</button>';
    var cancelControl = toggleId
      ? '<label class="jellyai-demo-inline-btn" for="' + toggleId + '" onclick="this.closest(\'.jellyai-modal-backdrop\').style.display=\'none\'">取消</label>'
      : '<button type="button" class="jellyai-demo-inline-btn" data-jellyai-close="true" onclick="window.JellyAIDemoCloseModal&&window.JellyAIDemoCloseModal()">取消</button>';
    var primaryControl = toggleId
      ? '<label class="jellyai-demo-action-btn" for="' + toggleId + '" onclick="this.closest(\'.jellyai-modal-backdrop\').style.display=\'none\'">' + modal.primary + '</label>'
      : '<button type="button" class="jellyai-demo-action-btn" data-jellyai-save="true" onclick="window.JellyAIDemoSaveModal&&window.JellyAIDemoSaveModal()">' + modal.primary + "</button>";
    return '<div class="jellyai-modal" role="dialog" aria-modal="true"><div class="jellyai-modal-head"><div class="jellyai-modal-title">' +
      modal.title +
      "</div>" +
      closeControl +
      '</div><div class="jellyai-modal-body">' +
      modal.body +
      '</div><div class="jellyai-modal-actions">' +
      cancelControl +
      primaryControl +
      "</div></div>";
  }

  function field(label, value) {
    return '<label class="jellyai-modal-field"><span>' +
      label +
      '</span><input type="text" value="' +
      value +
      '"></label>';
  }

  function option(title, desc, checked) {
    return '<label class="jellyai-modal-option"><input type="checkbox"' +
      (checked ? " checked" : "") +
      '><span><strong>' +
      title +
      '</strong><small>' +
      desc +
      "</small></span></label>";
  }

  function handleUploadInput(input) {
    var list = document.querySelector(".jellyai-upload-list");
    if (!list) return;
    var files = Array.prototype.slice.call(input.files || []);
    if (!files.length) return;
    list.innerHTML = files
      .map(function (file) {
        return "<div>" + file.name + " <span>待保存</span></div>";
      })
      .join("");
    var state = document.querySelector(".jellyai-modal-state");
    if (state) state.textContent = "已选择 " + files.length + " 个文档，点击保存配置后生效";
  }

  function saveDemoModal() {
    var state = document.querySelector(".jellyai-modal-state");
    if (state) state.textContent = "已保存：演示配置已更新";
    setTimeout(closeDemoModal, 650);
  }

  window.JellyAIDemoOpenModal = openDemoModal;
  window.JellyAIDemoCloseModal = closeDemoModal;
  window.JellyAIDemoSaveModal = saveDemoModal;
  window.JellyAIDemoUploadChange = handleUploadInput;
  window.JellyAIOpenSkills = function (event) {
    if (event) {
      event.preventDefault();
      event.stopPropagation();
    }
    openSkillsRoute();
  };
  window.JellyAIToggleMoreNav = toggleMoreNav;
  window.JellyAIOpenMoreNavItem = openMoreNavItem;

  document.addEventListener("change", function (event) {
    var input = event.target.closest && event.target.closest(".jellyai-upload-input");
    if (!input) return;
    handleUploadInput(input);
  });

  document.addEventListener("click", function (event) {
    var ticketClose = event.target.closest && event.target.closest("[data-jellyai-ticket-close]");
    if (ticketClose) {
      event.preventDefault();
      closeTicketModal();
      return;
    }
    var ticketSubmit = event.target.closest && event.target.closest("[data-jellyai-ticket-submit]");
    if (ticketSubmit) {
      event.preventDefault();
      if (ticketSubmit.disabled || ticketState.selectedBubbles.length === 0) {
        updateTicketLauncherState();
        return;
      }
      openTicketModal(null, selectedConversation());
      return;
    }
    var ticketCancel = event.target.closest && event.target.closest("[data-jellyai-ticket-cancel]");
    if (ticketCancel) {
      event.preventDefault();
      clearTicketSelection();
      setTicketSelectionMode(false);
      return;
    }
    var ticketSelect = event.target.closest && event.target.closest("[data-jellyai-ticket-select]");
    if (ticketSelect) {
      event.preventDefault();
      setTicketSelectionMode(!ticketState.selectionMode);
      return;
    }
    if (ticketState.selectionMode) {
      var bubble = event.target.closest && event.target.closest(".message .message-bubble");
      if (bubble) {
        event.preventDefault();
        event.stopPropagation();
        toggleTicketBubble(bubble);
        return;
      }
    }
    var demoNav = event.target.closest && event.target.closest("a[href*='demo=customer-service'],a[href*='demo=customer-followup'],a[href*='demo=knowledge-base'],a[href*='demo=tickets']");
    if (demoNav) {
      event.preventDefault();
      event.stopPropagation();
      var href = demoNav.getAttribute("href") || "";
      if (href) window.location.hash = href.replace(/^#/, "");
      setTimeout(renderCurrentDemo, 0);
      return;
    }
    var nativeNav = event.target.closest && event.target.closest(".sidebar a[href^='#/hermes/']:not(.jellyai-demo-nav)");
    if (getDemoKey() && nativeNav) {
      event.preventDefault();
      event.stopPropagation();
      navigateFromDemo(nativeNav);
      return;
    }
    var skillProxy = event.target.closest && event.target.closest("[data-jellyai-skill-proxy]");
    if (skillProxy) {
      event.preventDefault();
      event.stopPropagation();
      openSkillsRoute();
      return;
    }
    var moreToggle = event.target.closest && event.target.closest("[data-jellyai-more-toggle]");
    if (moreToggle) {
      toggleMoreNav(event);
      return;
    }
    var moreTarget = event.target.closest && event.target.closest("[data-jellyai-more-target]");
    if (moreTarget) {
      event.preventDefault();
      event.stopPropagation();
      openOriginalNav(moreTarget.dataset.jellyaiMoreTarget);
      return;
    }
    var action = event.target.closest && event.target.closest("[data-jellyai-modal]");
    if (action) {
      event.preventDefault();
      event.stopPropagation();
      openDemoModal(action.dataset.jellyaiModal);
      return;
    }
    if (event.target.closest && event.target.closest("[data-jellyai-close]")) {
      event.preventDefault();
      event.stopPropagation();
      closeDemoModal();
      return;
    }
    if (event.target.dataset && event.target.dataset.jellyaiModalBackdrop === "true") {
      event.stopPropagation();
      closeDemoModal();
      return;
    }
    if (event.target.closest && event.target.closest("[data-jellyai-save]")) {
      event.preventDefault();
      event.stopPropagation();
      saveDemoModal();
    }
  }, true);

  document.addEventListener("submit", function (event) {
    var form = event.target.closest && event.target.closest("[data-jellyai-ticket-form]");
    if (!form) return;
    event.preventDefault();
    saveTicketFromForm(form);
  }, true);

  window.addEventListener("hashchange", function () {
    ensureDemoNav();
    if (isChatRoute()) {
      ensureChatCreditBar();
      ensureComposerVisible();
      ensureChatTicketLauncher();
    }
    renderCurrentDemo();
  });

  function scheduleEnhancements(kind) {
    if (observerPending) return;
    observerPending = true;
    window.requestAnimationFrame(function () {
      observerPending = false;
      ensureJellyAIBranding();
      if (kind === "sidebar" || kind === "all") {
        ensureDemoNav();
      }
      if ((kind === "chat" || kind === "all") && isChatRoute()) {
        ensureChatCreditBar();
        ensureComposerVisible();
        ensureChatTicketLauncher();
      }
      if (getDemoKey()) renderCurrentDemo();
    });
  }

  function mutationTouches(node, selector) {
    return !!(node && node.nodeType === 1 && (node.matches && node.matches(selector) || node.closest && node.closest(selector) || node.querySelector && node.querySelector(selector)));
  }

  var observer = new MutationObserver(function (mutations) {
    var sidebarChanged = false;
    var chatChanged = false;
    for (var index = 0; index < mutations.length; index += 1) {
      var mutation = mutations[index];
      if (mutationTouches(mutation.target, ".sidebar, .sidebar-nav, .model-selector, .profile-selector")) sidebarChanged = true;
      if (isChatRoute() && mutationTouches(mutation.target, ".app-main, main")) chatChanged = true;
      Array.prototype.forEach.call(mutation.addedNodes || [], function (node) {
        if (mutationTouches(node, ".sidebar, .sidebar-nav, .nav-item, .model-selector, .profile-selector")) sidebarChanged = true;
        if (isChatRoute() && mutationTouches(node, ".app-main, main, textarea, input, [contenteditable='true'], [role='textbox']")) chatChanged = true;
      });
      if (sidebarChanged || chatChanged) break;
    }
    if (sidebarChanged) scheduleEnhancements("sidebar");
    else if (chatChanged) scheduleEnhancements("chat");
  });

  function start() {
    if (document.body) {
      observer.observe(document.body, { childList: true, subtree: true });
    }
    ensureJellyAIBranding();
    ensureDemoNav();
    ensureChatCreditBar();
    ensureComposerVisible();
    ensureChatTicketLauncher();
    renderCurrentDemo();
    if ("requestIdleCallback" in window) {
      window.requestIdleCallback(prefetchOriginalRouteChunks, { timeout: 2500 });
    } else {
      setTimeout(prefetchOriginalRouteChunks, 1200);
    }
    setTimeout(ensureDemoNav, 500);
    setTimeout(ensureJellyAIBranding, 550);
    setTimeout(ensureChatCreditBar, 800);
    setTimeout(ensureComposerVisible, 900);
    setTimeout(ensureChatTicketLauncher, 950);
    setTimeout(ensureDemoNav, 1500);
    setTimeout(ensureChatCreditBar, 1700);
    setTimeout(ensureComposerVisible, 1800);
    setTimeout(ensureChatTicketLauncher, 1850);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", start);
  } else {
    start();
  }
})();
