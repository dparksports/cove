// Hypervisor.framework availability probe (v0.2 diagnostics)
// build: clang -framework Hypervisor scripts/hvprobe.c -o hvprobe
// sign:  codesign --force --sign - --entitlements vm/entitlements.plist hvprobe
#include <Hypervisor/Hypervisor.h>
#include <stdio.h>
int main(void) {
    hv_return_t r = hv_vm_create(NULL);
    printf("hv_vm_create -> %d (0 = HV_SUCCESS)\n", r);
    return r;
}
