# StudyFlow

A study dashboard for students to manage tasks, track coding skills, run focus sessions and keep notes. Built with plain HTML, CSS and JavaScript, with no frameworks.

**Live demo:** https://fountainodin.github.io/StudyFlow/

![StudyFlow dashboard](screenshot.png)

## Features

- **Dashboard** with task, skill, session, day-streak and focus-time totals, an adjustable daily goal, an overdue alert and a 7-day activity chart with counts on the bars
- **Tasks** with priority levels, due dates ("Due today", "Overdue by 2 days"), inline editing, sorting by date, due date or priority, filter counts and Clear completed
- **Coding journey** to track skills with filled progress sliders, skill levels, an average progress summary and duplicate protection
- **Study timer** with 15, 25, 45 or 50 minute sessions, a progress ring, live status, the countdown in the browser tab title, and sessions that keep running after a page refresh
- **Study notes** with pinning, inline editing, search, a subject filter, sorting and subject suggestions
- **Undo** for every delete, shown as a notification with an Undo button
- **Backup and restore** your data as a file, with an Undo last restore button
- Sticky, swipeable mobile navigation, entrance animations that respect reduced-motion settings, keyboard-friendly controls and accessible labels

## How it works

All data is saved in your browser's `localStorage`, so there is no account or server. Use **Download Backup** regularly, because clearing your browser data removes your notes.

Your data is protected in several ways:

- Deleting a finished task never removes it from your daily and weekly progress, because completions are stored in their own history (`studyflow-task-log`).
- If saved data ever becomes unreadable, StudyFlow keeps a copy under a `-unreadable` key instead of overwriting it.
- If two tabs are open, each one picks up the other's changes instead of overwriting them.
- If the browser cannot save (private mode or full storage), StudyFlow keeps working and tells you to download a backup.
- Restoring a backup first saves what it replaces, so it can be undone.

The original keys `studyflow-tasks`, `studyflow-sessions`, `studyflow-skills`, `studyflow-notes` and `studyflow-session-log` are unchanged, so existing data carries over.

## What I learned

- Building and updating the page with DOM methods, using `textContent` instead of `innerHTML`
- Saving and loading data with `localStorage`, and handling corrupted data safely
- Keeping a timer accurate across refreshes by saving an end time
- Reading and writing files in the browser with `Blob` and `FileReader`
- Responsive CSS, design tokens with CSS variables and accessible forms

## Run it locally

1. Download or clone this repository.
2. Open `index.html` in your browser.

## Author

Fountain Odin, Software Engineering student at the University of Benin.