(function () {
  const REQUEST_EVENT = "ytwl:request";
  const RESPONSE_EVENT = "ytwl:response";

  if (window.__ytWatchLaterBridgeInstalled) {
    return;
  }

  window.__ytWatchLaterBridgeInstalled = true;

  function getRenderer(cardId) {
    return document.querySelector(`[data-ytwl-card-id="${cardId}"]`);
  }

  function getRendererData(renderer) {
    const candidates = [
      renderer,
      renderer?.querySelector("yt-lockup-view-model"),
      renderer?.querySelector("ytd-rich-grid-media"),
      renderer?.querySelector("ytd-thumbnail"),
      renderer?.querySelector("ytd-compact-video-renderer"),
      renderer?.querySelector("ytd-playlist-video-renderer")
    ];

    for (const candidate of candidates) {
      if (!candidate) {
        continue;
      }

      const data =
        candidate.data ||
        candidate.__data ||
        candidate.__dataHost?.data ||
        candidate.polymerController?.data ||
        candidate.inst?.data ||
        candidate.hostElement?.data;

      if (data) {
        return data;
      }
    }

    return null;
  }

  function normalizeCommand(command) {
    if (!command) {
      return null;
    }

    return command.innertubeCommand || command;
  }

  function getVideoIdFromCommand(command) {
    const endpoint = command?.playlistEditEndpoint;
    const action = endpoint?.actions?.[0];
    return action?.addedVideoId || action?.removedVideoId || null;
  }

  function getWatchLaterToggle(data) {
    const queue = [data];
    const seen = new WeakSet();

    while (queue.length) {
      const value = queue.shift();

      if (!value || typeof value !== "object") {
        continue;
      }

      if (seen.has(value)) {
        continue;
      }

      seen.add(value);

      const actions = value.thumbnailHoverOverlayToggleActionsViewModel?.buttons;
      if (Array.isArray(actions)) {
        const button = actions.find((entry) => {
          const toggle = entry?.toggleButtonViewModel;
          const defaultButton = toggle?.defaultButtonViewModel?.buttonViewModel;
          const toggledButton = toggle?.toggledButtonViewModel?.buttonViewModel;
          return (
            defaultButton?.iconName === "WATCH_LATER" ||
            toggledButton?.iconName === "WATCH_LATER" ||
            /watch later/i.test(defaultButton?.accessibilityText || "") ||
            /watch later/i.test(toggledButton?.accessibilityText || "")
          );
        });

        if (button?.toggleButtonViewModel) {
          return button.toggleButtonViewModel;
        }
      }

      if (Array.isArray(value)) {
        for (const item of value) {
          queue.push(item);
        }
        continue;
      }

      for (const child of Object.values(value)) {
        if (child && typeof child === "object") {
          queue.push(child);
        }
      }
    }

    return null;
  }

  function getCookie(name) {
    const prefix = `${name}=`;
    return document.cookie
      .split("; ")
      .find((entry) => entry.startsWith(prefix))
      ?.slice(prefix.length);
  }

  async function sha1Hex(value) {
    const buffer = new TextEncoder().encode(value);
    const digest = await crypto.subtle.digest("SHA-1", buffer);
    return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join(
      ""
    );
  }

  async function getSapisidHashHeader() {
    const sapisid = getCookie("SAPISID") || getCookie("__Secure-3PAPISID");
    if (!sapisid) {
      return null;
    }

    const timestamp = Date.now();
    const digest = await sha1Hex(`${timestamp} ${sapisid} ${window.location.origin}`);
    return `${timestamp}_${digest}`;
  }

  function getInnertubeContext() {
    return (
      window.ytcfg?.get?.("INNERTUBE_CONTEXT") || {
        client: {
          clientName:
            window.ytcfg?.get?.("INNERTUBE_CONTEXT_CLIENT_NAME") ||
            window.ytcfg?.get?.("INNERTUBE_CLIENT_NAME") ||
            "WEB",
          clientVersion:
            window.ytcfg?.get?.("INNERTUBE_CONTEXT_CLIENT_VERSION") ||
            window.ytcfg?.get?.("INNERTUBE_CLIENT_VERSION") ||
            ""
        }
      }
    );
  }

  function getCardData(cardId) {
    const renderer = getRenderer(cardId);

    if (!renderer) {
      return null;
    }

    const data = getRendererData(renderer);
    const toggle = getWatchLaterToggle(data);

    if (!toggle) {
      return null;
    }

    const defaultButton = toggle.defaultButtonViewModel?.buttonViewModel;
    const toggledButton = toggle.toggledButtonViewModel?.buttonViewModel;
    const command = normalizeCommand(defaultButton?.onTap);
    const toggledCommand = normalizeCommand(toggledButton?.onTap);

    if (!command || !toggledCommand) {
      return null;
    }

    return {
      isToggled: Boolean(toggle.isToggled),
      label: defaultButton?.accessibilityText || "Watch Later",
      toggledLabel: toggledButton?.accessibilityText || "Added",
      command,
      toggledCommand,
      videoId: getVideoIdFromCommand(command) || getVideoIdFromCommand(toggledCommand)
    };
  }

  async function executeCommand(command) {
    const app = document.querySelector("ytd-app");
    if (app?.resolveCommand) {
      try {
        const result = await app.resolveCommand(command);
        if (result !== false) {
          return { success: true, mode: "resolveCommand" };
        }
      } catch (error) {
        console.debug("Watch Later bridge resolveCommand failed", error);
      }
    }

    const apiUrl = command?.commandMetadata?.webCommandMetadata?.apiUrl;
    const endpointKey = Object.keys(command || {}).find(
      (key) => key !== "commandMetadata" && /Endpoint$/.test(key)
    );
    const endpointPayload = endpointKey ? command[endpointKey] : null;
    const apiKey = window.ytcfg?.get?.("INNERTUBE_API_KEY");
    const context = getInnertubeContext();

    if (!apiUrl || !endpointPayload || !apiKey || !context) {
      return { success: false, reason: "missing-endpoint-data" };
    }

    const url = new URL(apiUrl, window.location.origin);
    url.searchParams.set("key", apiKey);
    url.searchParams.set("prettyPrint", "false");

    const client = context.client || {};
    const authHeader = await getSapisidHashHeader();
    const headers = {
      "content-type": "application/json",
      "x-origin": window.location.origin,
      "x-youtube-bootstrap-logged-in": window.ytcfg?.get?.("LOGGED_IN") ? "1" : "0",
      "x-youtube-client-name": String(client.clientName || ""),
      "x-youtube-client-version": String(client.clientVersion || "")
    };

    if (authHeader) {
      headers.Authorization = `SAPISIDHASH ${authHeader}`;
    }

    const sessionIndex = window.ytcfg?.get?.("SESSION_INDEX");
    if (sessionIndex !== undefined && sessionIndex !== null) {
      headers["x-goog-authuser"] = String(sessionIndex);
    }

    const response = await fetch(url.toString(), {
      method: "POST",
      credentials: "include",
      headers,
      body: JSON.stringify({
        context,
        ...endpointPayload
      })
    });

    return {
      success: response.ok,
      mode: "fetch",
      status: response.status
    };
  }

  window.addEventListener(REQUEST_EVENT, async (event) => {
    const { requestId, type, payload } = event.detail || {};
    let result = null;

    try {
      if (type === "get-watch-later-data") {
        result = getCardData(payload?.cardId);
      } else if (type === "execute-command") {
        result = await executeCommand(payload?.command);
      }
    } catch (error) {
      result = {
        success: false,
        error: error?.message || String(error)
      };
    }

    window.dispatchEvent(
      new CustomEvent(RESPONSE_EVENT, {
        detail: {
          requestId,
          result
        }
      })
    );
  });
})();
