# #1210 physical-phone acceptance

The checks below are pending. Automated route, upload and image-dimension tests do not establish visual sharpness on a physical phone.

- [ ] #1580: On a 3x phone, upload a new profile photo and confirm it looks sharp in the large profile header (84/88/96 CSS px, requesting the 384 px copy). Confirm small rows request the 96 px copy. Existing avatars keep their unchanged 256 px large copy until the person re-uploads; no upscaling. Record the phone, deployed version, time and observed result.
