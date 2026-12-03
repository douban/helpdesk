<template>
  <div>
    <component :is="getComponent(field)"
               v-for="field in schema"
               v-show="field.visible !== false"
               :key="field.name"
               :value="formData[field.name]"
               v-bind="field"
               @input="updateForm(field.name, $event)">
    </component>
  </div>
</template>

<script>

export default {
  name: 'DynamicForm',
  props: ['schema', 'value'],
  data () {
    return {}
  },
  computed: {
    formData () {
      return this.value || {}
    }
  },
  methods: {
    updateForm (fieldName, v) {
      if (v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0)) {
        // empty value, remove it
        this.$delete(this.formData, fieldName)
      } else {
        this.$set(this.formData, fieldName, v)
      }
      this.$emit('input', this.formData)
    },
    getComponent(field) {
      return "FormWidgets" + field.fieldType
    }
  }
}
</script>
