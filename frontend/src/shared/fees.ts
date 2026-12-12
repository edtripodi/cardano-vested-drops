// The claim fee output must hold the ledger minimum for its address and datum, so a fee below it is topped up
// (`MIN_FEE_OUTPUT_LOVELACE` of the off-chain package, which the test keeps in step). Not imported from there:
// that would pull the whole transaction library into the first load.
const MIN_FEE_OUTPUT_LOVELACE = 1_200_000n

/** What a claim of one leaf pays as protocol fee, in lovelace. */
export const claimFeeShown = (claimFee: string): string => {
  const fee = BigInt(claimFee)
  return (fee > MIN_FEE_OUTPUT_LOVELACE ? fee : MIN_FEE_OUTPUT_LOVELACE).toString()
}
