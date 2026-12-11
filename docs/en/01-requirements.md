# Requirements

[Back to the overview](README.md) | Next: [Installation](02-installation.md)

## ioBroker

| Part | Minimum |
|---|---|
| js-controller | 6.0.11 |
| Admin | 7.6.20 |
| Node.js | 22 |

You set up the adapter in the instance settings of the admin. There is no separate tab in the menu.

## Access point

- One or more [OpenEPaperLink](https://github.com/OpenEPaperLink/OpenEPaperLink) access points (AP) with firmware 2.85
  or later. The adapter is tested with 2.85 and 3.01.
- The ioBroker host must be able to reach the AP over the network (HTTP and WebSocket, normally port 80). To search for
  access points, the adapter sends a UDP request (port 16033, broadcast and multicast) into the local network. If the AP
  is in another network, or if ioBroker runs in a container without host network, you enter its address by hand.
- Pixel fonts in the JSON transfer need firmware 3.01 or later, and the TinyTTF text layout needs firmware 2.95 or
  later. With older firmware, such layouts go as an image (see [Layout editor](05-layout-editor.md)).

## Tags

All tags that an AP knows appear in the adapter. You pair them at the AP as usual. The adapter does not pair tags.

## What the adapter does not do

- It does not install firmware, neither on APs nor on tags. If you want, it only tells you that a newer one exists (see
  [Monitoring](09-monitoring.md)).
- It does not replace the web interface of the AP. You change settings that the adapter does not know there.

## Optional

- **AI picture:** an API key from Google Gemini (project with billing) or OpenAI (experimental, not tested). See
  [AI picture](07-ai-picture.md).
- **Charts from the history:** an instance of `history`, `sql` or `influxdb` that records the state.
