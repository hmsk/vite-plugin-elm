<script setup>
import { ref } from 'vue'

const step = ref(5)
const counted = ref(null)
</script>

<template>
  <elm-counter label="Vue" :props="{ step }" @countChanged="(event) => (counted = event.detail)"></elm-counter>
  <button @click="step++">Step up</button>
  <p v-if="counted !== null">Vue got {{ counted }}</p>
</template>
