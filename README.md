# yt frequency muffle and boost studio

chrome equalizer and sound muffler extension built to lower or raise sound levels on youtube videos at set times or on demand using separate sound bands and saved rules

## main parts

- five sound bands (sub bass, bass, mids, presence, treble) with sliders from -40 db to +18 db for muffling or boosting
- limiter toggle to tame loud boosts and reduce harsh distortion
- small drag box that only shows up when the extension button is clicked
- now button to grab current video second fast
- preset saving and per video timestamp lists stored locally
- works with timeline jumps and loop extensions by reading video current time
- manual start engine and pause engine buttons so sound stays off until started

## files

- manifest.json - extension setup and content script entry
- background.js - handles toolbar click and toggles box
- content.js - storage class audio filter and boost chain ui wiring and time check loop
- ui.html - layout for the floating box
- styles.css - styling for the floating box
- icon.jpg - extension icon

## setup

1. put files inside one folder
2. open chrome://extensions and enable developer mode
3. click load unpacked and choose the folder
4. open youtube and click the extension button

## notes

some protected streams can block web audio routing and youtube updates its page elements often so toggling pause and start resets the hook if needed

## funny

- this was deprecated before it was finished haha