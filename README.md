# ID Card Studio – online version

- **`/`** is the public registration form. People enter their details, Aadhaar number and photo.
- **`/admin`** is your dashboard, behind a password. New registrations show as **NEW**. You review them, assign exam centres, design the card and print.

It uses **MongoDB Atlas** for data, **Cloudinary** for photos and **Vercel** for hosting. All three have free plans that are enough for this.

---

## 1. MongoDB Atlas (about 5 minutes)

1. Go to https://cloud.mongodb.com and create a **free M0 cluster**.
2. Go to **Database Access → Add new database user**. Choose username and password authentication, and copy the password.
3. Go to **Network Access → Add IP Address → Allow access from anywhere** (`0.0.0.0/0`).
   Vercel's servers don't have fixed IP addresses, so this is required.
4. Go to **Database → Connect → Drivers** and copy the connection string. It looks like this:
   `mongodb+srv://USER:<password>@cluster0.xxxxx.mongodb.net/?retryWrites=true&w=majority`
   Replace `<password>` with the real password.

You don't need to create collections. The app creates `people` and `meta` in the database named by `MONGODB_DB` (default `idcard`).

## 2. Cloudinary (about 2 minutes)

1. Go to https://cloudinary.com and sign up or log in.
2. In **Dashboard → API Keys**, copy the **API environment variable**. It looks like this:
   `CLOUDINARY_URL=cloudinary://123456789:abcDEF@your-cloud-name`

Photos are saved in the `idcard/registrations` and `idcard/people` folders. They are cropped to 720 × 900 px around the face.

## 3. Run it on your computer first (optional)

Install Node.js 18 or newer, then:

```bash
npm install
copy .env.example .env      # Windows   (macOS/Linux: cp .env.example .env)
# open .env and fill in the values
npm run dev
```

Open http://localhost:3000 for the form and http://localhost:3000/admin for the dashboard.

To try it **without any accounts**, using fake in-memory storage (data is lost on restart):

```bash
npm run dev:demo           # admin password: demo1234
```

On Windows, if `dev:demo` fails, use PowerShell:
`$env:DB_MOCK=1; $env:CLOUDINARY_MOCK=1; $env:ADMIN_PASSWORD="demo1234"; $env:SESSION_SECRET="local-demo-secret-0123456789"; node dev-server.js`

## 4. Deploy to Vercel

1. Push this folder to a **GitHub** repository. `.env` is ignored, so your secrets stay out of Git.
2. On https://vercel.com, go to **Add New → Project** and import the repository.
   - **Framework preset:** Other. Leave the build command empty. The output directory comes from `vercel.json`.
3. Under **Environment Variables**, add:

| Name | Value |
|---|---|
| `MONGODB_URI` | your Atlas connection string |
| `MONGODB_DB` | `idcard` |
| `CLOUDINARY_URL` | your Cloudinary URL |
| `ADMIN_PASSWORD` | a long password for the dashboard |
| `SESSION_SECRET` | any random text of 32+ characters |

4. Click **Deploy**. Your site will be at `https://<project>.vercel.app`.
   - Registration link: `https://<project>.vercel.app/`
   - Dashboard: `https://<project>.vercel.app/admin`

If you change environment variables later, go to **Deployments → ⋯ → Redeploy**.

## Using it

1. Open **/admin** and log in.
2. Click **🔗 Registration link** to copy it, share it on WhatsApp, or show the QR code. In the same window you can open or close registration, change the form heading, and add a message.
3. New registrations appear on the **Videographers** tab marked **NEW**, with a count on the tab. Click **⟳ Refresh** or wait about 45 seconds.
4. **Exam centres** tab: add centres or import an Excel list. **🗑 Remove all centres** clears them for the next exam.
5. Assign a centre per person, or several at once with *Assign selected to*. Assigning a centre or saving an edit marks the person as reviewed.
6. **Card design** controls size, cards per sheet, text sizes and labels. Design changes are saved to the database.
7. **Print cards**: pick centres or people, then print or save as PDF.

## People correcting their own details

- **Two ways in:**
  - After registering, people see an **edit link**, which they can copy or send to their own WhatsApp.
  - They can also use **"Already registered? Correct your details"** on the form, with their registration number (e.g. JV-R012), mobile number and date of birth.
- **What they can change:** any field, including the photo. They type their Aadhaar number again only if it was wrong.
- **In your dashboard:** corrected registrations are marked **EDITED**, and the person's changes are never overwritten by an older dashboard copy.
- **When it stops:** editing stops once their card is marked printed. You can turn self-editing off in **🔗 Registration link**.

## Privacy notes

- **Aadhaar check:** numbers must pass the official Verhoeff checksum. The same Aadhaar can't register twice.
- **Aadhaar on cards:** the number is masked (XXXX XXXX 1234) unless you turn that off in Card design → Front side details.
- **Admin access:** only someone with `ADMIN_PASSWORD` can see the data. The login cookie is signed and HTTP-only, and lasts 7 days.
- **What's public:** the dashboard page contains no personal data. All data comes from `/api/admin/*`, which requires login.
- **After the exam:** delete people you no longer need (⋯ → Delete all). Deleting a person also deletes their photo from Cloudinary.

## Files

```
public/index.html          registration form
public/admin/index.html    dashboard (card designer + printing)
api/config.js              public form settings
api/register.js            receives registrations, uploads photo
api/self.js                lets a person find and correct their registration
api/admin/login.js         login / logout
api/admin/data.js          load everything for the dashboard
api/admin/record.js        save / delete one person
api/admin/meta.js          save design settings and centre list
api/_lib/                  database, Cloudinary, auth, validation helpers
dev-server.js              local test server
```
