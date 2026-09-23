# Home-visit privacy: no patient photo/video capture

Product rule, not just an implementation detail: a home-visit technician
never captures a photo or video of the patient. "Results" means the scan
export from the portable device (ultrasound still/DICOM), nothing else.

## How this is enforced

- **No camera-capture affordance in `sudacare-technician`.** The results-
  upload screen only offers "attach from device storage" / auto-sync from
  the portable scanner, never a live camera view. This is the actual
  control — a mimetype check alone can't tell a scan export from a phone
  photo, since both are ordinary images.
- **Server-side mimetype restriction** (`HomeVisitRequestsService.uploadResults`,
  see `resultsFileFilter`) only accepts `image/*` or `application/dicom`.
  This blocks obviously-wrong uploads (e.g. a video file) but is a backstop,
  not the primary guarantee — see above.
- **Auto-sync from the portable device** at job completion writes to the
  same endpoint under the same restriction, so there's no separate,
  looser upload path once that integration exists.

## What this does not cover

Nothing prevents a technician from using their phone's camera app directly
and uploading the result through the OS file picker — the app-level control
is a UX/product boundary, not a device-level one. If this needs hardening
further (e.g. detecting camera-roll-sourced images), that's a deliberate
follow-up, not an oversight in this pass.
