// What can run beside the main thread (src/engine/kernelJobs.ts). A job reads what the main thread leaves alone until it
// has joined, and writes memory of its own.
#include "kernel.h"

void animator_compute(void *animator, const void *layers, const void *end);
void spring_run(void *springs, const void *commands, const void *end);

typedef struct { i32 done, kind, result, pad, at[8]; f64 box[6]; /* or numbers */ } Job;
_Static_assert(sizeof(Job) == 96, "kernelJobs.ts");
#define P(k) ((void *)j->at[k])
EXPORT void job_run(Job *j) {
  switch (j->kind) {
    case 0: spring_run(P(0), P(1), P(2)); break;
    case 3: animator_compute(P(0), P(1), P(2)); break;
  }
}
