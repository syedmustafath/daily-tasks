# Custom calendar hours per day

**Why:** weekend chores and personal tasks run outside the fixed 11:00–18:00 window.

**Goals:** each day can have its own calendar start/end; days with no setting stay 11:00–18:00; a set day stays fixed.
**Non-goals:** a global or weekly preset; changing other days when one is edited.

**Approaches:** (A) hours saved per day (chosen); (B) keep the 11:00 anchor with negative offsets (fragile); (C) one global weekend setting (not per day).

**Design (A):**
- A day may carry `base` (minutes after midnight) and `len`. Absent means 660 and 420. Items keep their start as minutes after that day's `base`, so existing data needs no migration. Changing a day's hours shifts item offsets so clock times stay put.
- "⏱ Hours" button in the Schedule header opens a dialog: Start/End in 30-minute steps, 06:00–24:00, minimum 2 hours, plus Reset to 11:00–18:00.
- Refuses to shrink past existing items and names them; nothing is moved or deleted.
- Carry-over uses the next day's hours (repeating tasks keep their clock time). Google Calendar push and the "now" line use the day's own window. Hours sync with the rest of the day data.
