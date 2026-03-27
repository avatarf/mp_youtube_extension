const REQUEST_EVENT = "ytwl:request";
const RESPONSE_EVENT = "ytwl:response";
const CARD_SELECTOR = [
  "ytd-rich-item-renderer",
  "ytd-video-renderer",
  "ytd-grid-video-renderer",
  "ytd-compact-video-renderer",
  "ytd-playlist-video-renderer"
].join(", ");

let nextCardId = 1;
let bridgeReady = false;
let scanQueued = false;

injectBridge();
installObservers();
queueScan();

function injectBridge() {
  if (document.documentElement.dataset.ytwlBridgeInjected) {
    bridgeReady = true;
    return;
  }

  const script = document.createElement("script");
  script.src = chrome.runtime.getURL("page-bridge.js");
  script.dataset.ytwlBridge = "true";
  script.onload = () => {
    bridgeReady = true;
    script.remove();
    queueScan();
  };

  document.documentElement.dataset.ytwlBridgeInjected = "true";
  (document.head || document.documentElement).append(script);
}

function installObservers() {
  const observer = new MutationObserver(() => {
    queueScan();
  });

  observer.observe(document.documentElement, {
    childList: true,
    subtree: true
  });

  window.addEventListener("yt-navigate-finish", queueScan, true);
  window.addEventListener("load", queueScan, { once: true });
}

function queueScan() {
  if (scanQueued) {
    return;
  }

  scanQueued = true;
  requestAnimationFrame(() => {
    scanQueued = false;
    scanCards();
  });
}

async function scanCards() {
  if (!bridgeReady) {
    return;
  }

  const cards = document.querySelectorAll(CARD_SELECTOR);
  for (const card of cards) {
    if (!isSupportedCard(card)) {
      continue;
    }

    if (!card.dataset.ytwlCardId) {
      card.dataset.ytwlCardId = String(nextCardId++);
    }

    if (card.dataset.ytwlInitialized === "working" || card.querySelector(".ytwl-button")) {
      continue;
    }

    card.dataset.ytwlInitialized = "working";
    enhanceCard(card).catch((error) => {
      console.debug("Failed to enhance card", error);
      delete card.dataset.ytwlInitialized;
    });
  }
}

function isSupportedCard(card) {
  return Boolean(findThumbnailAnchor(card));
}

function findThumbnailAnchor(card) {
  return (
    card.querySelector("a.yt-lockup-view-model__content-image") ||
    card.querySelector("a#thumbnail") ||
    card.querySelector("ytd-thumbnail a") ||
    card.querySelector("a[href*=\"/watch?\"]")
  );
}

async function enhanceCard(card) {
  const anchor = findThumbnailAnchor(card);
  if (!anchor) {
    delete card.dataset.ytwlInitialized;
    return;
  }

  const state = await requestBridge("get-watch-later-data", {
    cardId: card.dataset.ytwlCardId
  });

  if (!state?.command || !state?.toggledCommand) {
    delete card.dataset.ytwlInitialized;
    return;
  }

  anchor.classList.add("ytwl-anchor");

  const button = document.createElement("button");
  button.type = "button";
  button.className = "ytwl-button";
  button.dataset.state = state.isToggled ? "added" : "default";
  button.dataset.defaultLabel = state.label;
  button.dataset.toggledLabel = state.toggledLabel;
  button.title = state.isToggled ? state.toggledLabel : state.label;
  button.setAttribute("aria-label", state.isToggled ? state.toggledLabel : state.label);
  button.innerHTML = `
    <svg class="ytwl-icon-clock" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 2a10 10 0 1 0 10 10A10.01 10.01 0 0 0 12 2Zm0 18a8 8 0 1 1 8-8a8.01 8.01 0 0 1-8 8Zm1-8.59V7h-2v5l4.5 2.67l1-1.65Z"></path>
    </svg>
    <svg class="ytwl-icon-check" viewBox="0 0 24 24" aria-hidden="true">
      <path d="m9.55 18.2l-4.2-4.2l1.41-1.41l2.79 2.79l7.69-7.69l1.41 1.41Z"></path>
    </svg>
  `;

  button.__ytwlState = state;
  button.addEventListener("click", onButtonClick, true);

  anchor.append(button);
  card.dataset.ytwlInitialized = "true";
}

async function onButtonClick(event) {
  event.preventDefault();
  event.stopPropagation();
  event.stopImmediatePropagation();

  const button = event.currentTarget;
  if (button.getAttribute("aria-busy") === "true") {
    return;
  }

  const currentState = button.dataset.state === "added";
  const state = button.__ytwlState;
  const command = currentState ? state.toggledCommand : state.command;

  button.setAttribute("aria-busy", "true");

  try {
    const result = await requestBridge("execute-command", { command });
    if (!result?.success) {
      return;
    }

    const nextState = !currentState;
    button.dataset.state = nextState ? "added" : "default";
    button.title = nextState ? button.dataset.toggledLabel : button.dataset.defaultLabel;
    button.setAttribute(
      "aria-label",
      nextState ? button.dataset.toggledLabel : button.dataset.defaultLabel
    );
  } finally {
    button.setAttribute("aria-busy", "false");
  }
}

function requestBridge(type, payload) {
  return new Promise((resolve) => {
    const requestId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;

    function onResponse(event) {
      if (event.detail?.requestId !== requestId) {
        return;
      }

      window.removeEventListener(RESPONSE_EVENT, onResponse);
      resolve(event.detail?.result || null);
    }

    window.addEventListener(RESPONSE_EVENT, onResponse);
    window.dispatchEvent(
      new CustomEvent(REQUEST_EVENT, {
        detail: {
          requestId,
          type,
          payload
        }
      })
    );
  });
}
