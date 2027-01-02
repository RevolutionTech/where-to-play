# 0034: City and Country of a Collection

Status: accepted (2027-01-02)

## Context

A collection had one free-text `location`, for example "Oakland, CA" or "Kitchener, ON, Canada". US locations did not name the country. The Places page must filter collections by country, and it cannot do that safely from free text.

bg-shortlist reads `location` ([0013](0013-shared-collections-read-access.md)).

## Decision

- **`collections` has `city` and `country`.** The city can include a state or province, for example "Oakland, CA" or "London, England". A collection has both values or no value. A check constraint enforces this.
- **`location` stays as a generated column.** Its value is `city, country`. bg-shortlist reads it without a change. Nothing can write it, so it cannot disagree with `city` and `country`.
- **`country` is plain text with agreed names.** Use "USA", "UK", and the full English name of each other country. The list of places is small, and a person reviews each new collection. An enum or a table of countries needs more work for each new country, with little gain.
- **The Places page filters in the browser.** The page already gets all collections in one response. A filter in the browser needs no new request, and the public response stays the same for all users, so a shared cache can keep it. The selected country is in the URL.
- **The upsert refuses a list with `location`.** Old list files have this key. The insert ignores it, so such a list would erase the city and the country.

## Consequences

- The migration fills `city` and `country` from `location`. It adds "USA" to each location that ends with a US state code or DC. The `location` of these collections now ends with ", USA", and bg-shortlist shows the new value.
- A different spelling of a country, for example "United States", adds a second option to the filter. Use a country that `list-collections` shows when there is one.
- A list file with `location` needs an edit before the next upsert.
- Do not drop `location` before you coordinate with bg-shortlist.
