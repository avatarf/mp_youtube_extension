# YouTube Watch Later Hover Restore

This Chrome extension restores the old hover-style `Watch Later` button on YouTube video thumbnails.

## Install

1. Open `chrome://extensions`.
2. Enable `Developer mode`.
3. Click `Load unpacked`.
4. Select this folder:

   `/Users/laszlofarkas/Documents/sandbox/mp_youtube_extension`

## How it works

- Detects YouTube video cards on Home, Subscriptions, search results, and similar feeds.
- Reads YouTube's own hidden `WATCH_LATER` hover command from the card data that is still present in the page.
- Injects a top-right hover button that matches the old interaction pattern.
- Executes YouTube's own command handler in page context, with a direct endpoint fallback if needed.

## Notes

- The extension is designed for signed-in YouTube usage because `Watch Later` is tied to the account playlist.
- YouTube changes its DOM frequently, so the bridge intentionally discovers the action payload dynamically instead of hard-coding video IDs or private API shapes.
