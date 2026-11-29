---
inclusion: always
---

# Keep screenshots small

Every image you read stays in the session history and is re-sent with every later request. Large requests (above about 2 MB) often fail with "Error sending prompt: Internal error" (`write ERANGE` in the Kiro logs). Keep the session small.

## Capturing emulator screenshots

Save as JPEG, 800 px tall, quality 60. That is about 50 KB per shot instead of about 180 KB as PNG.

```zsh
adb -s emulator-5554 exec-out screencap -p > /tmp/shots/raw.png \
  && sips -Z 800 -s format jpeg -s formatOptions 60 /tmp/shots/raw.png --out /tmp/shots/s.jpg >/dev/null
```

- Read only the `.jpg`. Never read the raw PNG.
- The screenshot is 360x800 and the device is 1080x2400, so device coordinates = screenshot coordinates x 3.
- To check small details (font size, icon alignment), crop the area you need instead of reading a larger full screen: `sips -c <height> <width> --cropOffset <y> <x> raw.png --out crop.jpg -s format jpeg -s formatOptions 70`.

## How many to take

- Use `adb shell uiautomator dump` (text output) to find buttons, labels and tap coordinates. Do not take a screenshot just to find where to tap.
- Take a screenshot only to verify a visual result, normally one per screen state you need to check.
- Do not re-read a screenshot you have already seen.
- If a task needs many screenshots (for example a full visual audit), tell the user before starting and suggest splitting it across sessions.
