import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';
import {createTranslator} from 'next-intl';
import * as followNames from '../src/lib/social/follow-name.ts';

const source = readFileSync(new URL('../src/components/social/PersonProfile.tsx', import.meta.url), 'utf8');
const {outputText} = ts.transpileModule(source, {
  compilerOptions:{module:ts.ModuleKind.CommonJS, target:ts.ScriptTarget.ES2022, jsx:ts.JsxEmit.ReactJSX},
});

function nodes(node) {
  if (Array.isArray(node)) return node.flatMap(nodes);
  return node?.props ? [node,...nodes(node.props.children)] : [];
}

for (const locale of ['en','ja']) {
  test('profile follow controls and pending text name the person in '+locale, () => {
    const messages = JSON.parse(readFileSync(new URL('../messages/'+locale+'.json', import.meta.url), 'utf8'));
    const useTranslations = namespace => createTranslator({locale, namespace, messages});
    const jsx = (type, props) => ({type, props});
    const exports = {};
    const deps = {
      'react/jsx-runtime':{jsx, jsxs:jsx, Fragment:'fragment'},
      react:{useState:value=>[value,()=>{}], useRef:value=>({current:value})},
      'next-intl':{useTranslations},
      'next/link':{default:'a'},
      'next/navigation':{useRouter:()=>({})},
      '@/components/ui/ActionButton':{ActionButton:'button'},
      '@/components/ui/Button':{Button:'button'},
      '@/components/ui/Sheet':{Sheet:'sheet'},
      '@/components/Avatar':{default:'avatar'},
      '@/lib/auth/shared-return':{withSharedReturn:path=>path},
      '@/lib/social/follow-name':followNames,
      '@/lib/auth/fetch-as':{},
      '@/components/MealShare':{ProfileShare:'profile-share'},
      '@/components/ui/profileAction':{profileActionClass:'profile-action'},
      './SocialFeed':{default:'feed'},
      './ExampleMark':{default:'ExampleMark'},
    };
    vm.runInNewContext(outputText, {exports,require(name) {
      assert.ok(name in deps, name);
      return deps[name];
    }});
    const t = useTranslations('social');
    for (const [state, signedIn] of [[null,true],[null,false],['accepted',true],['pending',true]]) {
      const handle = 'sora.eats';
      const person = {handle, follow_state:state, meals:0, followers:0, following:0};
      const tree = nodes(exports.default({person,signedIn,cards:[],next:null}));
      const expected = t(followNames.followNameKey(state),{handle});
      if (state === 'pending') {
        assert.ok(tree.some(node=>node.props.className==='sr-only'&&node.props.children===expected));
        assert.ok(tree.some(node=>node.props['aria-hidden']==='true'&&node.props.children===t('requested')));
      } else {
        const control = tree.find(node=>node.props['aria-label']===expected);
        assert.equal(control?.type,signedIn?'button':'a');
        assert.equal(control.props.children,t(state==='accepted'?'following':'actions.request'));
      }
    }
  });
}
