import esbuild from 'esbuild';

const stub = {
  name: 'stub-node-builtins',
  setup(build) {
    build.onResolve({ filter: /^(fs|path|crypto|os)$/ }, args => ({
      path: args.path,
      namespace: 'node-stub'
    }));
    build.onLoad({ filter: /.*/, namespace: 'node-stub' }, () => ({
      contents: 'const noop={};export default noop;export const promises=noop;export const existsSync=()=>false;',
      loader: 'js'
    }));
  }
};

await esbuild.build({
  entryPoints: ['build/entry.mjs'],
  bundle: true,
  format: 'iife',
  minify: true,
  target: 'es2019',
  platform: 'browser',
  outfile: 'build/ocr.bundle.js',
  plugins: [stub],
  logLevel: 'info',
  legalComments: 'none'
});
