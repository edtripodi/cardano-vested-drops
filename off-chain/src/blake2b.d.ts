declare module "blake2b" {
  interface Blake2b {
    update(input: Uint8Array): Blake2b;
    digest(): Uint8Array;
  }
  export default function blake2b(outlen: number): Blake2b;
}
