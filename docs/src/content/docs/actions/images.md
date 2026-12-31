---
title: Images and device trackers
description: Save image entities, step through image collections, run image processing and report legacy device tracker locations.
---

`image snapshot` saves an image entity to a path on the Home Assistant host, which must be in `allowlist_external_dirs`. `image_processing scan` processes an image now:

```bash
ha-bridge image snapshot /config/www/doorbell.jpg doorbell_last_ring
ha-bridge image_processing scan front_door_faces
```

For camera snapshots on this machine, see [Cameras](/actions/cameras).

## Image collections

`collection_image` changes what the image entity of an Image Collection helper shows. It needs Home Assistant 2027.1 or newer:

```bash
ha-bridge collection_image select-first holiday_photos
ha-bridge collection_image select-last holiday_photos
ha-bridge collection_image select-next holiday_photos
ha-bridge collection_image select-previous holiday_photos --wrap
ha-bridge collection_image shuffle holiday_photos
ha-bridge collection_image select-image media-source://media_source/local/beach.jpg holiday_photos
```

`select-next` and `select-previous` stop at the end of the collection; `--wrap` goes round to the other end instead. `select-image` takes the media source ID of any image, in the collection or not. Home Assistant requires a content type but works the real one out itself, so `--content-type` can be left at its default.

## Device trackers

`device_tracker see` reports a legacy tracker's location. Identify it with `--mac`, `--dev-id` or both:

```bash
ha-bridge device_tracker see --dev-id laptop --location-name home
ha-bridge device_tracker see --dev-id phone --latitude 51.5072 --longitude -0.1276 --gps-accuracy 20 --battery 80
```

| Command | Home Assistant action |
| --- | --- |
| `image snapshot` | `image.snapshot` |
| `collection_image select-image` | `collection_image.select_image` |
| `collection_image select-first`, `select-last` | `collection_image.select_first`, `select_last` |
| `collection_image select-next`, `select-previous` | `collection_image.select_next`, `select_previous` |
| `collection_image shuffle` | `collection_image.shuffle` |
| `image_processing scan` | `image_processing.scan` |
| `device_tracker see` | `device_tracker.see` |

See [`ha-bridge image`](/commands/image), [`ha-bridge collection_image`](/commands/collection-image), [`ha-bridge image_processing`](/commands/image-processing) and [`ha-bridge device_tracker`](/commands/device-tracker) for every argument and flag.
