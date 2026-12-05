// One language's strings, every area joined (generated with the areas: keep its imports in step). The app loads it
// alone, as a chunk of its own, when this is the interface's language (localeLoad.ts).
import type { Dictionary } from '../types';
import core from '../areas/core/pt-BR';
import shared from '../areas/shared/pt-BR';
import prefs from '../areas/prefs/pt-BR';
import cloud from '../areas/cloud/pt-BR';
import chat from '../areas/chat/pt-BR';
import shell from '../areas/shell/pt-BR';
import main from '../areas/main/pt-BR';

const dict: Dictionary = Object.assign({}, core, shared, prefs, cloud, chat, shell, main);
export default dict;
