// For answers that are the same for every user. Their data changes rarely, and a shared cache
// keeps traffic on BGG and the database low.
export const PUBLIC_CACHE_CONTROL = "public, max-age=300, s-maxage=3600";
