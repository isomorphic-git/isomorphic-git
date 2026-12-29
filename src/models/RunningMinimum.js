import { compareStrings } from '../utils/compareStrings.js'

// This is convenient for computing unions/joins of sorted lists.
export class RunningMinimum {
  constructor() {
    // Using a getter for 'value' would just bloat the code.
    // You know better than to set it directly right?
    this.value = null
  }

  consider(value) {
    if (value === null || value === undefined) return
    if (this.value === null) {
      this.value = value
    } else if (compareStrings(value, this.value) < 0) {
      // The lists are sorted with compareStrings, so the minimum must use it too
      this.value = value
    }
  }

  reset() {
    this.value = null
  }
}
