// Portuguese (Brazil): every area's strings, as one language the desktop loads on its own (`locale.ts`)
import type { Dictionary } from '../types';
import core from '../areas/core/pt-BR';
import shared from '../areas/shared/pt-BR';
import prefs from '../areas/prefs/pt-BR';
import cloud from '../areas/cloud/pt-BR';
import chat from '../areas/chat/pt-BR';
import shell from '../areas/shell/pt-BR';
import main from '../areas/main/pt-BR';

const strings: Dictionary = { ...core, ...shared, ...prefs, ...cloud, ...chat, ...shell, ...main };
export default strings;
