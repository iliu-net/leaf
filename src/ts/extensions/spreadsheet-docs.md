---
title: Spreadsheet Blocks
---

# Spreadsheet Blocks

The spreadsheet plugin lets you embed CSV data with formula support
directly in your notes.  Cells starting with `=` are evaluated as
formulas using standard spreadsheet syntax.

## Usage

Use `spreadsheet` or `calc` as the language tag on a fenced code block:

````markdown
```spreadsheet
Item,Price,Qty,Total
Widget,10.00,3,"=ROUND(B2*C2,2)"
Gadget,15.50,2,"=ROUND(B3*C3,2)"
,,Subtotal,"=SUM(D2:D3)"
```
````

> **Quoting:** The block is plain CSV — an unquoted comma splits a
> cell.  Any formula containing a comma (every function with
> arguments) must therefore be double-quoted: `"=ROUND(B5-C5,2)"`,
> `"=SUM(D2:D3)"`.  Formulas without commas (`=B2*C2`) work unquoted.
> Inside a quoted cell, string literals double their quotes, CSV
> style: `"=IF(B4="""",""yes"",""no"")"` is the formula
> `=IF(B4="","yes","no")`.

### Blank cells

Blank cells behave like Excel blanks:

- In arithmetic they count as `0`: `=B5-C5` with empty `B5`/`C5`
  gives `0`.
- In ranges they are ignored: `SUM`, `AVERAGE`, `COUNT` skip blanks
  (a fully blank range counts as `0`).
- In string contexts they stay empty: `=CONCATENATE(A1,"x")` with
  empty `A1` gives `x`, and `=IF(A1="","yes","no")` sees the blank
  as `""`.

### Errors

Formula errors render as `#VALUE!`, `#DIV/0!`, `#NAME?`, `#ERROR!`
and friends, with the cell marked in the error style.  `#UNRESOLVED!`
means the formula referenced a cell that could not be evaluated
(a missing or circular reference).

### Supported formula syntax

- **Arithmetic:** `+` `-` `*` `/` `^`
- **Comparisons:** `=` `<>` `<` `>` `<=` `>=`
- **Cell references:** `A1`, `B2` (A1 notation)
- **Ranges:** `SUM(A1:A5)`, `AVERAGE(B2:D2)`
- **String literals:** `"hello"` (double-quoted)

### Common functions

`SUM`, `AVERAGE`, `MIN`, `MAX`, `COUNT`, `COUNTA`, `IF`,
`ROUND`, `ROUNDUP`, `ROUNDDOWN`, `ABS`, `SQRT`, `POWER`,
`CONCATENATE`, `LEFT`, `RIGHT`, `MID`, `LEN`, `TRIM`,
`UPPER`, `LOWER`, and many more.

> **Note:** The parser evaluates all formulas at render time into a
> static HTML table.  This is not an interactive spreadsheet — the
> table is read-only.

## Configuration

Add `"spreadsheet"` to the `markdown.plugins` list in your spa-config:

```json
{
  "markdown": {
    "plugins": ["spreadsheet"]
  }
}
```

No additional options are required.
