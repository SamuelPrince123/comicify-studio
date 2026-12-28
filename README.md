# Comicify Studio

Turns photos and movie stills into Classic Cartoon or Comic Book images, inside your browser. Images are never uploaded. It uses traditional image filters, not generative AI, so it does not redraw faces or scenes.

## Put it online (one time, free)

1. Unzip comicify-studio.zip.
2. On github.com choose **New repository**, name it `comicify-studio`, set it to **Public**, and create it.
3. Click **uploading an existing file**. Open the unzipped `comicify-studio` folder, select everything inside it, drag it onto the page, then click **Commit changes**.
4. Open **Settings > Pages**. Under **Source** choose **Deploy from a branch**, pick `main` and `/ (root)`, then **Save**.
5. After a few minutes your site is at `https://YOUR-USERNAME.github.io/comicify-studio/`.

## Daily use

Open the site in Chrome or Edge, choose images or a folder, pick a style, click **Convert all images**, then **Download all as ZIP**. Clear results afterwards to free memory.

## Updating

Upload the changed files to the same repository and commit. The site updates by itself.
To change the code, edit `source/`, then run `npm install` and `npm run build` there (needs Node.js; not needed for normal use).

## Limits

- JPG, PNG and WebP only.
- No fixed image limit, but very large batches depend on your laptop's memory.
- Images over 2048 px are filtered at 2048 px and scaled back to their original size, so fine detail softens.
- Output is PNG, which can be larger than the original.
