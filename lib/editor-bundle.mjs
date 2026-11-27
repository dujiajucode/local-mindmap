import { createHash } from 'node:crypto'

export const editorChunk = 'dist/js/chunk-ef5c9f42.js'
const upstreamChunkHash = 'e40625bbc70bc4430366629ec2e11f1e5d512c6b8218d2e54b1a3f994f8de1f1'
const statisticsFreeHash = '2edbf4db837337fcba1d76bc628c2fc71a74a78a7a27e1d98627dd052a934e48'
const sha256 = value => createHash('sha256').update(value).digest('hex')

export function removeEditorStatistics(bytes) {
  const digest = sha256(bytes)
  if (digest === statisticsFreeHash) return bytes.toString('utf8')
  if (digest !== upstreamChunkHash) {
    throw new Error('编辑器资源校验失败，请重新运行 npm run setup。')
  }

  const source = bytes.toString('utf8')
    .replace(/,ct=v;function ht\(t,e\)\{.*?var vt=gt;/, ';')
    .replace('function Ot(){vt("editor","UA-129966929-1")}', '')
    .replace('this.options.usageStatistics&&Ot(),', '')
    .replace(/254:function\(t,e,n\)\{"use strict";var i=n\(956\);.*?t\.exports=a\},(?=322:function)/, '')
    .replace('rK=(a(934),a(391),', 'rK=(a(934),')
    .replace(/,\w+=[te]\.usageStatistics|usageStatistics:(?:!0|this\.options\.usageStatistics|\w+),/g, '')
  if (sha256(source) !== statisticsFreeHash) throw new Error('无法移除上游编辑器的使用统计。')
  return source
}

export function hardenEditor(bytes) {
  let source = removeEditorStatistics(bytes)
  const replacements = [
    ['U_.sanitize(t,p({ADD_TAGS:G_,ADD_ATTR:["rel","target","hreflang","type"],FORBID_TAGS:["input","script","textarea","form","button","select","meta","style","link","title","object","base"]},e))',
      'window.localMindmapContent.note(t)'],
    ['IK().sanitize(e,t({ADD_TAGS:PK,ADD_ATTR:["rel","target","hreflang","type"],FORBID_TAGS:["input","script","textarea","form","button","select","meta","style","link","title","object","base"]},n))',
      'window.localMindmapContent.note(e)'],
    ['window.katex=dS.a', 'window.katex=window.localMindmapContent.katex'],
    ['dS.a.render(e,n,t.config)', 'window.katex.render(e,n,t.config)'],
    ['dS.a.renderToString(t)', 'window.katex.renderToString(t)'],
    ['t=t.replace(r.outerHTML,`$${r.getAttribute("data-value")}$`)',
      't=t.replace(r.outerHTML,()=>`$${(r.getAttribute("data-value")||"").replaceAll("<","&lt;")}$`)'],
    ['this.mindMap.opt.openRealtimeRenderOnNodeTextEdit&&setTimeout(()=>{this.mindMap.emit("node_text_edit_change",{node:this.mindMap.richText.node,text:this.mindMap.richText.getEditText(),richText:!0})},0)',
      `const richText = this.mindMap.richText;
      if (this.mindMap.opt.openRealtimeRenderOnNodeTextEdit) setTimeout(() => {
        if (!richText?.showTextEdit || this.mindMap.richText !== richText) return;
        this.mindMap.emit("node_text_edit_change", { node: richText.node, text: richText.getEditText(), richText: true });
      }, 0)`],
    ['const h=`<div>${n}</div>`;c.innerHTML=h', 'const h=`<div>${window.localMindmapContent.rich(n)}</div>`;c.innerHTML=h'],
    ['handleDataToRichText(t){const e=t.richText;t.richText=!0,t.resetRichText=!0,e||(t.text=Object(b["V"])(t.text))}',
      'handleDataToRichText(t){if(!t.richText){t.richText=!0,t.resetRichText=!0,t.text=Object(b["V"])(t.text)}}'],
    ['this.handleDataToRichTextOnInit()}bindEvent()',
      'this.pluginOpt.preserveDocument||this.handleDataToRichTextOnInit()}bindEvent()'],
    ['removePlugin(t){let e=Ql.hasPlugin(t);', 'removePlugin(t,options){let e=Ql.hasPlugin(t);'],
    ['beforePluginRemove&&this[t.instanceName].beforePluginRemove()',
      'beforePluginRemove&&this[t.instanceName].beforePluginRemove(options)'],
    ['beforePluginRemove(){this.transformAllNodesToNormalNode(),document.head.removeChild(this.styleEl),this.unbindEvent(),this.mindMap.removeAppendCss("richText"),this.mindMap.deleteEditNodeClass(dA)}',
      `beforePluginRemove({preserveDocument} = {}) {
        if (preserveDocument) this.removeTextEditEl();
        else this.transformAllNodesToNormalNode();
        this.beforePluginDestroy();
        this.mindMap.removeAppendCss("richText");
      }`],
    ['window.takeOverApp&&this.$bus.$emit("app_inited",this.mindMap)',
      `window.takeOverApp&&(
        this.mindMap.setDocumentRichTextMode = enabled => {
          const map = this.mindMap;
          if (Boolean(map.richText) === enabled) return;
          const options = { preserveDocument: true };
          if (enabled) map.addPlugin(fA, options);
          else map.removePlugin(fA, options);
          this.$bus.$emit("toggleOpenNodeRichText", enabled);
        },
        this.$bus.$emit("app_inited", this.mindMap)
      )`],
    ['this.textEditNode.innerHTML=this.cacheEditingText||e}else this.textEditNode.innerHTML=this.cacheEditingText||w;',
      'this.textEditNode.innerHTML=window.localMindmapContent.rich(this.cacheEditingText||e)}else this.textEditNode.innerHTML=window.localMindmapContent.rich(this.cacheEditingText||w);'],
    ['function Na(){const{hyperlink:t,hyperlinkTitle:e}=this.getData();if(!t)return;',
      'function Na(){const{hyperlink,hyperlinkTitle:e}=this.getData(),t=window.localMindmapContent.safeLink(hyperlink);if(!t)return;'],
    ['(new Os["a"]).to(t).target("_blank");l.node', '(new Os["a"]).to(t).target("_blank").attr("rel","noopener noreferrer");l.node'],
    ['e&&a.add(Object(Os["i"])(`<title>${e}</title>`))', 'e&&window.localMindmapContent.title(a.node,e)'],
    ['e&&o.add(Object(Os["i"])(`<title>${e}</title>`))', 'e&&window.localMindmapContent.title(o.node,e)'],
    ['e.first().before(Object(Os["i"])(`<title>${t}</title>`))', 'window.localMindmapContent.title(e.node,t)'],
    ['this.textEditNode.innerHTML=h.join("<br>")', 'window.localMindmapContent.lines(this.textEditNode,h)'],
    ['this.textEditNode.innerHTML=d.join("<br>")', 'window.localMindmapContent.lines(this.textEditNode,d)'],
    ['e.className="footer",e.innerHTML=t', 'e.className="footer",e.textContent=t'],
    ['Array.from(t).forEach(t=>{t.setAttribute("target","_blank")})',
      'Array.from(t).forEach(t=>{t.setAttribute("target","_blank"),t.setAttribute("rel","noopener noreferrer")})'],
    ['hasFileURL(){const t=this.$route.query.fileURL;return!!t&&/\\.(smm|json|xmind|md|xlsx)$/.test(t)}',
      'hasFileURL(){return false}'],
    ['async handleFileURL(){try{const t=this.$route.query.fileURL;if(!t)return;const e=this.getRegexp().exec(t);if(!e)return;const n=e[1],i=await fetch(t),r=await i.blob(),o={raw:r};"smm"===n||"json"===n?this.handleSmm(o):"xmind"===n?this.handleXmind(o):"md"===n&&this.handleMd(o)}catch(t){console.log(t)}}',
      'handleFileURL(){}'],
    ['supportFileStr(){return".smm,.json,.xmind,.md"}', 'supportFileStr(){return".smm,.json,.md"}'],
    ['getRegexp(){return new RegExp(".(smm|json|xmind|md)$")}', 'getRegexp(){return /\\.(smm|json|md)$/}'],
    ['onChange(t){this.getRegexp().test(t.name)?this.fileList.push(t):',
      'onChange(t){if(t.raw.size>window.localMindmapContent.maximumDocumentBytes){this.fileList=[],this.$message.error("导入文件超过 32 MiB。");return}this.getRegexp().test(t.name)?this.fileList.push(t):'],
    ['async readFile(){let t=await cs.getFile(),e=new FileReader;',
      'async readFile(){let t=await cs.getFile();if(t.size>window.localMindmapContent.maximumDocumentBytes){this.$message.error("导入文件超过 32 MiB。");return}let e=new FileReader;'],
    ['e=JSON.parse(t.target.result);if("object"!==typeof e)throw new Error(this.$t("import.fileContentError"));',
      'e=JSON.parse(t.target.result.replace(/^\\uFEFF/,""));window.localMindmapContent.cleanDocument(e);'],
    ['setData(t){this.handleShowLoading();let e=null;t.root?(this.mindMap.setFullData(t),e=t.root):(this.mindMap.setData(t),e=t),',
      'setData(t){this.handleShowLoading();let e=null;try{t.root?(this.mindMap.setFullData(t),e=t.root):(this.mindMap.setData(t),e=t)}catch(error){this.handleHideLoading();this.$message.error(error.message);return}'],
    ['customHandleClipboardText:xq,defaultNodeImage', 'customHandleClipboardText:window.localMindmapContent.clipboard,defaultNodeImage'],
    ['async paste(){const{errorHandler:t,handleIsSplitByWrapOnPasteCreateNewNode:e,handleNodePasteImg:n,disabledClipboard:i,onlyPasteTextWhenHasImgAndText:r}=this.mindMap.opt;if(!i&&Object(b["f"])())try{const i=await Object(b["E"])();',
      `async paste(clipboard, canApply = () => true) {
        const { errorHandler:t, handleIsSplitByWrapOnPasteCreateNewNode:e, handleNodePasteImg:n, disabledClipboard:i, onlyPasteTextWhenHasImgAndText:r } = this.mindMap.opt;
        if (!canApply()) return;
        if (clipboard || (!i && Object(b["f"])())) try {
          const i = clipboard ?? await Object(b["E"])();
          if (!canApply()) return;
      `],
    ['const t=await this.mindMap.opt.customHandleClipboardText(s);if(!Object(b["bb"])(t))',
      'const t=await this.mindMap.opt.customHandleClipboardText(s);if(clipboard&&t==="")return;if(!Object(b["bb"])(t))'],
    ['catch(o){t(vs["b"].CUSTOM_HANDLE_CLIPBOARD_TEXT_ERROR,o)}if(i){',
      'catch(o){t(vs["b"].CUSTOM_HANDLE_CLIPBOARD_TEXT_ERROR,o);if(clipboard)return}if(!canApply())return;if(i){'],
    ['t.length>1&&e?e().then(()=>{this.mindMap.execCommand("INSERT_MULTI_CHILD_NODE",[],t.map(t=>({data:{text:t},children:[]})))}).catch(()=>{this.mindMap.execCommand("INSERT_CHILD_NODE",!1,[],{text:s})}):this.mindMap.execCommand("INSERT_CHILD_NODE",!1,[],{text:s})',
      `if (t.length > 1 && e) {
        e().then(() => {
          if (canApply()) this.mindMap.execCommand("INSERT_MULTI_CHILD_NODE", [], t.map(text => ({ data: { text }, children: [] })));
        }).catch(() => {
          if (canApply()) this.mindMap.execCommand("INSERT_CHILD_NODE", false, [], { text: s });
        });
      } else this.mindMap.execCommand("INSERT_CHILD_NODE", false, [], { text: s });`],
    ['t=n&&"function"===typeof n?await n(a):await Object(b["db"])(a),this.activeNodeList.length>0&&this.activeNodeList.forEach',
      't=n&&"function"===typeof n?await n(a):await Object(b["db"])(a);if(!canApply())return;this.activeNodeList.length>0&&this.activeNodeList.forEach'],
    ['cutNode(t){if(this.activeNodeList.length<=0)return;let e=Object(b["P"])(this.activeNodeList).filter(t=>!t.isRoot);e=Object(b["ub"])(e);const n=e.map(t=>Object(b["n"])({},t,!0));e.forEach(t=>{Object(b["lb"])(t)}),this.clearActiveNodeList(),this.mindMap.render(),t&&"function"===typeof t&&t(n)}',
      `cutNode(afterCut, writeClipboard) {
        const selected = Object(b["P"])(this.activeNodeList).filter(node => !node.isRoot);
        if (!selected.length) return;
        const nodes = Object(b["ub"])(selected);
        const serializedNodes = nodes.map(node => Object(b["n"])({}, node, true));
        if (writeClipboard?.(serializedNodes) === false) return;
        nodes.forEach(node => Object(b["lb"])(node));
        this.clearActiveNodeList();
        this.mindMap.render();
        if (typeof afterCut === "function") afterCut(serializedNodes);
      }`]
  ]
  for (const [original, replacement] of replacements) {
    const position = source.indexOf(original)
    if (position < 0 || position !== source.lastIndexOf(original)) throw new Error('无法应用上游编辑器安全补丁。')
    source = source.replace(original, () => replacement)
  }
  return source
}
