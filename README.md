# Video Copilot

Video Copilot is a local vlog footage organizer with Supabase sign-in and saved projects. Create a project, upload clips, review suggested labels, and export the project's organized folder.

## Set up Supabase

1. Create or choose a [Supabase project](https://supabase.com/dashboard).
2. Run the SQL in [the project migration](supabase/migrations/202612100001_projects.sql) in its SQL Editor. This creates the projects and clips tables and restricts rows to the project owner.
3. Copy .env.example to .env. Set SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY from the Supabase Connect dialog. Use the publishable key or legacy anon key.
4. In Authentication → URL Configuration, set the Site URL to http://127.0.0.1:3480 and allow http://127.0.0.1:3480/ as a redirect URL. Leave the email provider enabled. If email confirmation is enabled, open the confirmation link in the same browser used to register.

## Start the app

Install Node.js 22 or later, then run these commands from the project folder.

~~~powershell
npm.cmd ci
npm.cmd start
~~~

Open [Video Copilot](http://127.0.0.1:3480). Sign in or create an account, then name your first project and choose video files.

The app reads camera and lens metadata with ExifTool. It samples frames at 25%, 50%, and 75% of each clip and offers editing controls for the vlog segment, visible location type, and shot size. To enable automatic context labels, [install and start Ollama](https://ollama.com/download), run the following command, then choose **Check status** in Video Copilot.

~~~powershell
ollama pull gemma3:4b
~~~

Group by vlog segment, shot size, location, camera, lens model, lens type, or focal length. **Export project folder** includes all analyzed clips using the current grouping and copies them into a new folder named after the project. **Download CSV** saves the labels for the current filter. Clips interrupted during analysis can be resumed from the project.

Supabase stores accounts, project names, grouping choices, and clip labels. Videos and sampled frames stay in the local .video-copilot directory. Reopen the project on the computer where the footage was uploaded to review its frames or export it. Keep your original footage independently backed up.

## Workflow references

- Moment or segment bins create a first pass through the footage. Camera data, locations, and shot sizes remain separately searchable. [Adobe Premiere footage organization](https://www.adobe.com/learn/premiere-pro/web/import-and-organize-travel-footage)
- A recorded lens model or focal range can identify a lens or distinguish a prime from a zoom. Missing values remain **Unknown**. [ExifTool video tags](https://exiftool.org/TagNames.pdf#page=548) · [Sony Catalyst Browse metadata guide](https://di.update.sony.net/NEX/nP6c1a6a3b/QuickStartGuide_CatalystPrepare_Browse_Ver2025.2.pdf#page=12)
- Three stills can miss brief action and audio. Use the review screen for mixed or ambiguous clips. [FFmpeg](https://ffmpeg.org/ffmpeg.html) · [Ollama vision](https://docs.ollama.com/capabilities/vision)
