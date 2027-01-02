/** The marks of the apps most asked for, kept in the app so they are there at once; the others come from the address the list gives. */
const FILES = import.meta.glob<string>('../../assets/app-logos/*.svg', { eager: true, import: 'default' });
const HERE = new Map(Object.entries(FILES).map(([path, url]) => [path.slice(path.lastIndexOf('/') + 1, -'.svg'.length), url]));

/** The picture at `logo`, from the app itself where it has it. */
export function keptLogo(logo: string): string {
  const name = /^https:\/\/logos\.composio\.dev\/api\/([\w-]+)$/.exec(logo)?.[1];
  return (name && HERE.get(name.toLowerCase())) || logo;
}
