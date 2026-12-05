// A short random id for a priority region (letters and digits, which the server accepts)
export function newRegionId(taken = []) {
  let id;
  do {
    id = Math.random().toString(36).slice(2, 8);
  } while (!id || taken.includes(id));
  return id;
}