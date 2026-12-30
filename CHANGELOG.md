# Changelog

All notable changes to ArchNest. Download any version from the [Releases page](https://github.com/SreehariSiju/ArchNest/releases).

## 1.0.38
- **Flat bases are no longer flagged:** *Lay flat* used to leave some models tilted by about 0.1°, so a flat base looked uneven. It now lays them exactly flat. Teeth and gums that lean out over the base are ignored; only a bottom that really hangs above the plate counts. Unevenness up to 0.3 mm is taken up on import by sinking the model that much.
- **No more cut and hole pop-ups:** a small notice at the top of the view says when a base is not flat or a hollow model has no vent holes. Its button selects those models and opens the *Cut* or *Holes* tool.
- **Pause, resume and stop a print** with the buttons under the print progress bar. Stop asks first.
- **Plate locking:** click the lock on a plate's button. Its models can't be moved, changed or removed, and new files go to another plate.
- **Print history:** every print with its STL names, printer, start time, result, duration, layers and resin, with search. It also reads the history kept by the printer.
- **Backup:** *Save backup* puts every build in one .zip, with all models as STL files under their own names. *Open backup* (or dropping the .zip on the plate) brings everything back where it was. Text on models comes back as part of the model.

## 1.0.37
- **Text wraps round the model:** text follows the surface of the model (curved front, sides, inside of the arch, round the corners) instead of standing flat in the air. Near the base or gum edge it moves up or down to stay on the model; a part that can't fit there is left out. Dragging from the gap between letters now moves the text instead of adding a second one.
- **Plate count fixed:** the model count on the plate buttons now updates every time models are added, removed, undone or moved.
- **Removing a model with ✕ in the list can be undone** with Ctrl+Z (before, Ctrl+Z undid the step before it).

## 1.0.36
- **No more false "Base is not flat":** the check now looks at one thing: is the whole arch there in the bottom layer? If so, nothing is asked or cut. A small flap or uneven bottom (up to 1.5 mm) is trimmed by itself (Ctrl+Z undoes it). Only a model with a real piece of its base missing is asked about; crowns, rings and other parts never are.
- **Raw scans become models on import:** an open scan is stood teeth up and level, the teeth are kept exactly as scanned, and a low flat base (about 3 mm under the scan) is added. The *Model* button is gone: nothing to press.
- **Finished models with hairline cracks** are no longer mistaken for raw scans.

## 1.0.35
- **Scan to model, rebuilt:** works like a model builder now. Select the scan and open *Model*: a red plane shows the trim height (automatic, or type your own). Everything below it is cut away (ragged scan edges, uneven bottom); the scan above it is kept exactly as scanned, so the teeth are untouched; the cut edge goes straight down to a flat base. No more solid blob or rough teeth.
- **Raw scans load teeth up:** an open intraoral scan is stood teeth up on import (not laid flat) and skips the *Base is not flat* question; the status line points to the *Model* tool.

## 1.0.34
- **Scan to model has its own button:** the new *Model* tool (under *Cut*) turns a raw scan into an arch model with a flat base.
- **Movable text, like PreForm:** *Add text*, click the model, then drag the text over the model to move it. While it is selected (blue box) change its text, size, depth or angle (⟲ / ⟳ 15°); *Delete text* or Del removes it. Ctrl+Z undoes each change. Text becomes part of the model when it is flipped, laid flat, filled or made into a model.
- **Squeeze more works on the whole build:** the models of all plates are packed again from the first plate on, so they fit on as few plates as possible; plates left empty are removed. Plates already sent to a printer stay as they are (also *To next plate* skips them).

## 1.0.33
- **Text on models:** the new *Text* tool puts a name or label on a model as raised letters. Type the text (empty = the model's name), set height and depth, click the spot on the model. Ctrl+Z removes it.
- **Several plates per build:** like Bambu Studio. When the models don't fit, Arrange and import put the rest on the next plate (a new one is added). *+ Plate* adds an empty plate, *To next plate* moves the selected models, click a plate to work on it, right-click its button to remove it. Each plate is sliced and sent on its own and its file is named after its own models.
- **Slice & print:** slices the plate, uploads it to the printer used before with this printer profile (or the one online with the same screen) and starts the print. One question before it starts, with *Don't ask again*. No matching printer found: the Send window opens.
- **Printed mark:** a green ✓ on the plate and a green plate border once the printer confirmed it got the file. It goes away when anything on that plate changes.
- **Scan to model:** in the Cut panel, *Make model* turns a raw scan into a printable arch model with a flat base (teeth up). A closed scan keeps every detail and gets a base under it; an open scan is rebuilt as a solid from its top surface down to the base.
- **Printers and resins:** adding a printer asks only for its name, screen resolution and build size (no preset printers), or import a ChiTuBox profile / .ctb. Resins follow the screen resolution: a 14K resin stays with the 14K printer, a new printer starts with the resins of a printer with the same screen, and an imported resin goes to the matching printer.

## 1.0.32
- **Your printers only:** a new install starts with no printers and asks for yours: pick a known printer (Phrozen Sonic Mighty Revo 14K / 16K) or *Other* and enter its size. *+ New printer* uses the same window. There are no built-in printers any more (and no *Restore built-in*): every printer in the list is yours and *Delete* removes it for good. Existing installs keep the printers they show now, with their resins, dead zones and builds.

## 1.0.31
- **Deleted printers stay deleted:** the printer list (and all settings) is now written to disk straight away and when the app closes, so a printer you delete no longer comes back after a restart.
- **Buy me a coffee:** ArchNest is free; if you'd like to support it, the yellow cup next to *Feedback* opens https://buymeacoffee.com/sreeharisiju.

## 1.0.30
- **Flat base check fixed:** only the bottom layer decides if a model sits flat. A model whose bottom touches the plate fully, or as an arc or ring across the model (an arch whose teeth lean out over the base), is left alone: no cut or fill is offered, and *Fill gaps* skips it. *Fill gaps* now only fills under surfaces that face down, so it no longer builds columns under the steep sides of the teeth.

## 1.0.29
- **Outer Boundary Offset:** new resin setting (*Accuracy* group) that moves the outside edge of every layer: a + value makes parts bigger, − smaller, to correct prints that come out too big or too small. Holes inside a layer keep their size. Set per resin profile, 0 = off.

## 1.0.28
- **Dead zone check print:** in *LCD dead*, *Make check print* makes a thin sheet (thickness you choose) where the whole screen lights up except the dead zones you marked. The printed sheet has gaps where the zones are, so you can check they sit on the real damaged spots. Save it or send it like any other file.

## 1.0.27
- **Fill gaps under the base:** for a model whose base is uneven but too short to cut, *Fill gaps* (in the "Base is not flat" question, or *Cut* > *Fill selected / Fill all*) fills the space between the plate and the underside of the model, up to the height you set, so it sits flat and keeps its full height. Ctrl+Z removes it.
- **Resin profiles per printer, like ChiTuBox:** each printer has its own resin list, and switching printer switches to that printer's resins. On first start your resins are split by name ("14K" ones go to the 14K, "16K" ones to the 16K); others are copied to every printer.

## 1.0.26
- **Slice & send:** next to *Slice* there is now a *Slice & send…* button. It slices the plate and opens *Send to printer* straight after, where you can send the file or send it and start the print. If the plate is already sliced, it opens the send window right away.

## 1.0.25
- **Updates inside the app:** ArchNest checks for a new version quietly in the background and downloads it. A small green arrow appears next to *Feedback* when it is ready; click it and choose *Restart and update*, and ArchNest updates itself and opens again, with your builds, settings, resins and dead zones kept. Nothing pops up by itself. (Portable and Linux copies: the arrow opens the download page.)

## 1.0.24
- **Simpler view cube arrows:** ▲ goes up one step and stops at the top, ▼ stops at the bottom, ◀ ▶ turn round the plate (front, right, back, left), and from the top or bottom ◀ ▶ drop to that side. Every click lands exactly on a face.

## 1.0.23
- **View cube arrows fixed:** every click lands exactly on a face, even quick clicks. From the top or bottom, the side triangles turn to that side of the plate, and pressing ▲ or ▼ again and again rolls all the way round (front, top, back, bottom).

## 1.0.22
- **View cube controls:** small triangles on each side of the cube turn the view 90° to the next face (above, below, left, right), the ⌂ home button sits at its top left, and X / Y / Z axis lines on the cube show the directions.

## 1.0.21
- **Full plate leaves out the last models by name:** import Upper 1–9 when only 8 fit and Upper 9 is the one parked beside the plate. Parked models are lined up in name order.
- **Delete** button for resin profiles in the side panel, next to *+ New resin* and *Import…*.
- Ctrl+A no longer highlights all the text in the side panels; it selects all models (inside a text box it still selects the text).

## 1.0.20
- **Resin settings named and grouped like ChiTuBox:** *Print* (layer height, exposure, transition layers, rest times) and *Lift and Retract* (distances and speeds shown as "first + second", with the first retract part worked out for you), so settings read the same as in ChiTuBox. The transition time step is shown too.

## 1.0.19
- **Sound when a print finishes:** a chime and a Windows notification when a printer you sent to reports *Finished*. Turn it on or off with the 🔔 button in the *Printers* card.
- **No accidental double send:** sending the same file to the same printer again within 30 minutes asks first.
- Summary card: the refresh button sits on the title line again, and the "estimate – slice for exact" note is gone (estimates still show ≈).
- Works the same on every computer: ArchNest no longer looks for other programs installed on the PC; everything it needs is built in.
- Clearer message when a printer refuses the connection for a short while after starting a print, instead of `ECONNREFUSED`.

## 1.0.18
- **Add and delete printers.** *+ New printer* under the printer list adds a printer by name; set its resolution and build size below and it keeps them. *Delete* removes the selected printer (built-in ones too; *Restore built-in* brings them back).

## 1.0.17
- **Export STL: solid, flat base.** Each model is cut at the plate (or at the support height for a cut model on supports), exactly where ArchNest cuts it when slicing, and the cut is closed with a flat base, including the ring-shaped base of hollow models. Before, the exported file still had the part below the plate, which ChiTuBox showed red and PreForm sliced into thin slivers on the first layers.
- The exported STL is named after the models, the same way as the sliced file.

## 1.0.16
- **File names from the model names.** Lab files named like `<patient>_<Upper|Lower>_<step>` (with or without *Final*, *Model* and so on) give plate names like `Angel L(0-5).ctb`, or `Angel L(0-2) U(1-3), Ben U5.ctb` for several patients. Step numbers are shortened to ranges, and very long names end in `+3 more`. Other models are counted (`+2 other`); with no such names at all the plate gets a date-based name as before. The name can still be changed in the Send window.

## 1.0.15
- **Encrypted CTB built in.** ArchNest now writes the encrypted `.ctb` itself, on any computer, for *Send to printer* and *Save .ctb*. Before, it needed an extra program; on a computer without it a plain `.ctb` was sent, which shows greyed out on Phrozen printers.
- **File type** in the Send window: *Auto* (encrypted CTB for network printers that use it, plain CTB for older ChiTu WiFi printers), *Encrypted CTB* or *Plain CTB*. Remembered per printer.
- Importing resin settings from an encrypted `.ctb` (for example from ChiTuBox) works on any computer.

## 1.0.14
- Safer sending: the converted encrypted CTB is checked before it goes to the printer (it must finish without errors and have the same resolution and layer count). A damaged file is no longer sent; you get a clear message instead of a greyed-out file on the printer. *Save .ctb* uses the same check.

## 1.0.13
- Home view button now sits centred under the view cube, with a house icon.

## 1.0.12
- **Accuracy test** in *Calibrate*: five 10 mm cubes (four corners and the centre) on a new build tab, to measure with calipers how true to size the printer prints across the plate. *Calibration test…* now offers the resin exposure test or the accuracy test.
- **Home view** button (⌂) next to the view cube: the whole plate seen at a slant from the front.
- **Check for updates** at the bottom of the left panel. ArchNest also checks once at start and shows new versions with their notes. Only the version number is asked from GitHub; nothing is sent.
- A fresh install starts with one generic resin profile instead of the developer's resin profiles. Profiles you already have are kept.

## 1.0.10
- **Feedback** button (top left): opens a short GitHub form to share your experience, report a problem or suggest a feature. Only the app version is filled in; nothing about your models is sent.
- README: "Everything automatic" overview and a Feedback section.

## 1.0.9
- Vent holes now look like real holes in the 3D view: you look into a dark opening in the model, instead of a coloured marker.
- README: new "At a glance" overview, "What's new" and this changelog.

## 1.0.8
- Holes panel: the input boxes line up.

## 1.0.7
- **Vent holes for hollow models.** New *Holes* tool in the tool strip:
  - *Auto place*: small half-round holes on the very bottom edge of each model, as far apart as possible (on an arch, the two back ends) and at least 4 mm below the top of the model there, so they stay clear of the teeth. Corners and wall ends are skipped.
  - *Click to add*: click the side of a model to add a hole; click a hole to remove it. Half-round at the base, or a round hole at the height you click.
  - Hole size and holes per model can be set. Undo works.
- **Every hollow model gets a prompt** to add vent holes: when you click *Apply hollow*, and when you import a model that is already hollow.
- **Hollow models import correctly:**
  - ArchNest detects models that are already hollow (closed inside, or open base).
  - The repair step no longer turns a hollow model's inner wall round, which used to fill it in.
  - Hollow models keep the orientation they were saved in, and skip the flat-base check.
- The slicer cuts the holes. With a closed hollow base, the floor is opened where a hole goes in, so the hole reaches the hollow inside.

## 1.0.6
- **Prints come out the right way round.** The layer images are now mirrored the way the printer expects. Versions 1.0.0 – 1.0.5 printed every plate mirrored (confirmed with a test print). Re-check LCD dead zones that were marked from those prints.
- All pop-ups are now part of the app, in its light or dark theme: confirmations (Remove all, Close tab, Delete resin, Start printing…), warnings and messages. Enter = OK, Esc = cancel. Actions that delete something have a red button.
- Orientation test file `test-stl/orientation_test_F.stl` (a plate with a raised F) to check print orientation.

## 1.0.3
- Models are repaired as they load: broken and duplicate triangles removed, wrong-way faces turned, holes filled, inside-out parts fixed.
- A base that doesn't rest flat on the plate gets a suggested cut height, and is cut only if you confirm.
- Ctrl+Z / Ctrl+Y undo and redo plate changes.
- Ctrl+C / Ctrl+X / Ctrl+V copy, cut and paste models.

## 1.0.1
- Much faster sending to the printer: 25 MB uploads in about 25 s instead of minutes.
- Send dialog shows upload speed and time left; printing starts reliably after upload.
- Live printer status card: progress, layer, time left and finish time.
- LCD dead zone tools: spot, brush, box and eraser, with undo. Dead zones are saved per printer.
- Summary refresh button; changing the resin marks the slice out of date.
- Import ChiTuBox `.cfgx` profiles.

## 1.0.0
- First release: auto-arrange, supports, hollowing, cut, exposure calibration, dead zones, GPU slicing to `.ctb`, sending to the printer, build tabs, light and dark mode.
