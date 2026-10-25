export function resolveDemoDatabaseTarget(argv) {
    if (argv.length === 0) return 'obbs_demo';
    if (argv.length === 2 && argv[0] === '--target' && argv[1] === 'obbs_demo_clean') return 'obbs_demo_clean';
    throw new Error('Expected the default obbs_demo target or the explicit --target obbs_demo_clean option.');
}
