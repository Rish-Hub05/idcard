# ID Card Studio – online version

| Page | Who uses it |
|---|---|
| `/` | **Registration form**: people register or correct their details, with a photo quality check |
| `/admin` | **Your dashboard**: review, assign, design, print, messages, attendance, reports |
| `/id?t=…` | **Digital ID card**: each person's own link |
| `/checkin` | **Exam-day check-in**: staff scan card QR codes (PIN login) |
| `/view` | **View-only access**: someone can see people, centres and duties but change nothing (separate password) |

It uses MongoDB Atlas (data), Cloudinary (private photos and card images) and Vercel (hosting).

---

## Environment variables (Vercel → Settings → Environment Variables)

| Name | Value |
|---|---|
| `MONGODB_URI` | Atlas connection string |
| `MONGODB_DB` | `idcard` |
| `CLOUDINARY_URL` | `cloudinary://KEY:SECRET@CLOUD` |
| `CLOUDINARY_FOLDER` | `idcard` |
| `ADMIN_PASSWORD` | long dashboard password (14+ characters recommended) |
| `SESSION_SECRET` | random text, 32+ characters |
| `DATA_KEY` | 64 hex characters, used to encrypt Aadhaar numbers. **Set it once and never change it.** If it is lost, stored Aadhaar numbers can't be read. Keep a copy in a password manager. |

After adding or changing a variable, go to **Deployments → ⋯ → Redeploy**.

## Deploying an update

```powershell
cd "D:\ID Card Studio\web-app"
git add .
git commit -m "update"
git push
```

Vercel deploys automatically. The first time you open `/admin` after this update, existing data is upgraded automatically:

- Aadhaar numbers are encrypted.
- Your current centres, shifts and duties become **Exam 1**.

## Features

- **Exams (⚙ Exams):** each exam has its own centres, shifts, duties, card design, digital cards and attendance. Registered people are shared by all exams. You can create, rename, archive or delete exams, and set the check-in PIN per exam.
- **Review:**
  - New and edited registrations are marked NEW or EDITED.
  - In **Edit**, choose **Approve** or **Reject**. Reject asks for a reason, which the person sees on their correction link.
  - Rejected people are never printed or auto-assigned.
- **Duplicate flags (Needs checking):** same mobile, same Aadhaar, same name and father, or a photo that looks the same.
- **Photo crop & edit**: after choosing a photo, people crop it to passport size, move, zoom, rotate and adjust brightness and contrast. Admins can do the same from Edit → ✂️ Crop / edit. The form explains that the photo is printed on the ID card exactly as uploaded.
- **My duties** (`/` → 📅 See my duties): people enter their mobile number and date of birth to see every duty: date, shift, time, centre, address, in-charge, a 📍 Google Maps button, a 📞 call-in-charge button, and their digital card if it's published. Add `{duties_link}` to your WhatsApp message to send it directly.
- **English / हिंदी**: the whole registration site (form, errors, photo editor, my duties) switches language with one tap and remembers the choice. Hindi opens automatically on Hindi phones.
- **Capital letters**: names, father's name, address, police station and all other text are saved in CAPITALS (email stays lowercase).
- **Photo quality check** on the form: warns about dark, washed-out, blurry or low-contrast photos, and no face or several faces where the browser supports face detection.
- **⚡ Auto-assign** (Centres & shifts tab):
  - Each centre has a "videographers needed per shift" number.
  - It fills empty places fairly (fewest duties first) and keeps a person at one centre per day.
  - You see a preview before anything changes.
- **📊 Overview:** counts, duty coverage per centre and shift, registrations per day, and live attendance.
- **📱 Digital cards:** Print cards → More options → *Publish digital cards* stores each selected person's card privately. They open it with their `/id?t=…` link. Publish again after you change someone's duty or the design.
- **💬 Messages:**
  - Editable duty and reminder templates with `{name} {id} {exam} {duties} {centre} {org} {card_link} {edit_link}`.
  - The WhatsApp button opens the chat with the message ready to send.
  - *Send next* goes through people one by one, and "sent" is recorded.
- **✅ Attendance:**
  - Set a staff PIN and share `/checkin`.
  - Staff log in with the PIN, then scan the card QR with the in-page scanner (Chrome on Android) or the phone's camera app, and tap **Mark present**.
  - The dashboard updates every 30 seconds, and you can also mark people present yourself.
  - Card QR codes contain the check-in link when Card design → Back side → *QR code contains* is set to "Check-in link". Print cards after setting the PIN.
- **📄 Reports (PDF):**
  - duty sheet per centre and shift, with photos and signature columns
  - attendance register, with check-in times
  - covering letter on your letterhead with the full list
  - Hindi text is supported.
- **👁 Viewer access** (dashboard header):
  - Set a separate viewer password and share `/view`. The viewer sees, per exam: registered people (name, ID, father, police station, status, and mobile and photo if you allow), centres, and who is on duty where in each shift, with coverage and arrivals.
  - They can search and print, but they **cannot change anything** and never see Aadhaar numbers, addresses or dates of birth. Rejected people are hidden from them.
  - You can turn it off or log out all viewers at any time, and changing the password logs everyone out.
- **🛡 Log:** last 300 security-relevant events (logins, failed logins, registrations, approvals, deletions, check-ins, link resets).

## Security

- **Aadhaar numbers:**
  - Stored encrypted with AES-256-GCM (`DATA_KEY`).
  - Duplicate checks use a keyed fingerprint (HMAC), so plain numbers are never stored.
  - The app refuses to run if `DATA_KEY` changes, instead of silently corrupting data.
  - Cards show the number masked by default.
- **Private images:** photos and card images are uploaded to Cloudinary as `authenticated` and shown only through signed URLs. Photos uploaded before this update stay at their old public URLs until replaced.
- **Admin login:**
  - Signed, HttpOnly, Secure, `SameSite=Strict` cookie that expires after 12 hours.
  - The password is compared in constant time.
  - Lockout after 8 wrong attempts per IP per 15 minutes, and 60 per hour from all IPs together.
- **Forged requests:** every state-changing request must carry the app's own header and come from the same origin.
- **Rate limits** are stored in MongoDB (with automatic expiry), so they work across Vercel instances. They cover registration, the correction lookup, card links, the check-in PIN and check-in calls.
- **Personal links** (correction, digital card, check-in QR):
  - HMAC-signed and tied to the person and exam.
  - **🔄 Reset links** in Edit makes old links and printed QR codes stop working.
  - Edits stop once the card is printed.
- **Check-in staff:**
  - They need the exam's PIN, which is hashed with scrypt and must be unique per exam.
  - They see only the masked mobile number, never Aadhaar.
- **Headers:**
  - Content-Security-Policy and HSTS.
  - X-Frame-Options DENY and nosniff.
  - Referrer-Policy no-referrer, so tokens in links don't leak.
  - Permissions-Policy (camera only for this site).
  - `noindex` on the admin, card and check-in pages.
- **Input cleaning:** every text field is cleaned on the server before it is stored. HTML tags, `<script>`, `javascript:` links, quotes, `= { } < >` and invisible characters are removed; letters in any language (including Hindi), digits and normal punctuation are kept. Excel exports guard against formula injection.
- **Input checks:**
  - Every field is length-limited and stripped of control characters and `< >`.
  - Aadhaar is checked with the Verhoeff checksum, mobile and date of birth are validated, and photos must be JPG, PNG or WEBP under 4 MB.
- **Errors:** messages never reveal internal details.

**Recommended in Atlas:**
- Use a database user with *readWrite* on the `idcard` database only.
- Turn on backups.

**Keep private:** `.env`, the Atlas credentials file and the Cloudinary URL. Never commit them; `.gitignore` already excludes `.env`.

## Hobby plan note

Vercel's free (Hobby) plan allows at most 12 serverless functions. This project uses **one** (`api/index.js`), which handles every API route.

## Local testing

```bash
npm install
npm test            # 26 automated security & API tests (no accounts needed)
npm run dev:demo    # full app at http://localhost:3000 with in-memory data, admin password demo1234
```
