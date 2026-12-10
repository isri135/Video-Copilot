# Video Copilot

Video Copilot is a local footage organizer for wedding editors. It scans a folder of videos, reads camera metadata, and extracts stills at 25%, 50%, and 75% of each clip. An optional local vision model suggests a wedding moment, location type, shot size, and short description.

## Start on Windows

Install Node.js 22 or later. From the project folder, run:

~~~powershell
npm.cmd ci
npm.cmd start
~~~

Open [Video Copilot](http://127.0.0.1:3480). Use the full path to a footage folder, such as the path copied from File Explorer with **Copy as path**. The app includes clips inside subfolders. To stop the server, press Ctrl+C in the terminal.

To enable automatic visual labels, [install and start Ollama](https://ollama.com/download), then run:

~~~powershell
ollama pull gemma3:4b
~~~

In the app, choose **Check status** and enable **Auto-label with local AI**. The model download is about 3.4 GB. The app sends three stills per clip to Ollama on this computer. Metadata, review, grouping, and export also work without Ollama. The local server listens on 127.0.0.1. GitHub stores the application source.

## Organize an edit

1. **Import & analyze** a footage folder. Click a clip to see its three samples and edit any label. Filter **Needs review** to find clips with missing or mixed visual labels, analysis errors, or manual labeling still to do.
2. Start with **Wedding moment** for the main edit. Getting ready, ceremony, speeches, and dancing work as story bins. Add **Shot size** to find coverage, **Location type** to find shots with matching surroundings, or **Source subfolder** when reviewing separate cards from cameras of the same model. **Camera model** groups by the camera that the file identifies. Use **Lens model**, **Lens type**, or **Focal length** when comparing equipment or selecting a consistent look.
3. **Download CSV** to save the visible clips and their labels. **Export copies** creates a new folder of video files grouped by the current one- or two-level bin choice and retains the relative source paths within each bin. This keeps identical clip names from different cards separate. Import those folders as bins in your editor. Keep the original footage and its companion files together for your archive.

The clip library and manual edits are held in the browser session. Export the CSV or copies before refreshing the app or switching to another source folder. The copy export includes video files. Import attempts MP4, MOV, M4V, MXF, MTS, M2TS, AVI, MKV, WebM, and CRM. Decoding depends on the clip's codec and FFmpeg support.

## Research behind the defaults

- **Wedding moment first.** Wedding editors commonly create bins for prep, ceremony, and reception and pull related footage into selects. Moment bins help assemble the story. Shot size, location type, and camera data remain independently searchable and can become bins later. [Wedding Film Editing Workflow](https://camrinimt.com/blog/wedding-film-editing-workflow-premiere-pro) · [Wedding Workflows](https://weddingworkflows.com/wedding-video-editing-workflow/) · [Adobe Premiere organization workflow](https://www.adobe.com/learn/premiere-pro/web/import-and-organize-travel-footage)
- **Camera cards and multicam.** Preserve card or device subfolders in the master footage library. Camera and moment grouping serve different review tasks. During multicam editing, timecode or audio sync can matter more than finding matching-looking frames. [Wedding footage backup and bin workflow](https://sortedd.io/use-cases/wedding-filmmakers) · [Editor discussion on wedding multicam](https://www.reddit.com/r/VideoEditing/comments/1yfqujx/how_do_you_organise_a_project_with_400_clips_before/)
- **Shot size as an editing tag.** Wide shots show a subject in its setting. Close-ups can highlight a reaction or detail. A focal length measures the lens setting and depends on the camera and scene for its visual effect. [Adobe shot size reference](https://www.adobe.com/content/dam/cc/us/en/cct/autumn-winter-guide/pdf/FY22Q3_CC_Stock_US_EN_AutumnWinterInsightsGuide_ReducedSize.pdf#page=12)
- **Lens data from metadata.** Video Copilot uses ExifTool for embedded camera and lens tags, then checks a matching XMP sidecar named like Clip001.mp4.xmp or Clip001.xmp. A named focal range in a lens model can indicate a zoom and a named fixed focal length can indicate a prime. Missing fields display **Unknown**, which is common with unchipped lenses, incompatible adapters, or files with stripped metadata. For supported Sony originals, the Catalyst Browse metadata inspector offers another way to check what the camera recorded. [ExifTool QuickTime tag reference](https://exiftool.org/TagNames.pdf#page=548) · [Apple camera lens key](https://developer.apple.com/documentation/avfoundation/avmetadatakey/quicktimemetadatakeycameralensmodel) · [Sony Catalyst Browse metadata guide](https://di.update.sony.net/NEX/nP6c1a6a3b/QuickStartGuide_CatalystPrepare_Browse_Ver2025.2.pdf#page=12)
- **Three sample frames.** FFmpeg seeks to the three requested positions. The frames are useful for relatively consistent clips, with **Mixed** and **Unknown** available for uncertain cases. Brief events between frames and audio cues such as a speech or vows may require review in the source clip. The model labels visible setting types such as garden or reception space. [FFmpeg documentation](https://ffmpeg.org/ffmpeg.html) · [Ollama vision](https://docs.ollama.com/capabilities/vision) · [Ollama structured output](https://docs.ollama.com/capabilities/structured-outputs)
