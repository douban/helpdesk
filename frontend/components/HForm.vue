<template>
  <a-spin tip="Loading ..." :spinning="spinning" :delay="delayTime">
    <a-layout :style="{ background: '#fff', padding: '24px', margin: '0 0 0 24px', minHeight: '280px' }">
      <a-divider orientation="left"><h3>{{name}}</h3></a-divider>
      <div
        v-show="resultVisible"
        :class="['ant-alert', 'ant-alert-' + resultType, 'ant-alert-no-icon']"
        style="margin: 16px;"
        v-html="submitResult"
      >
      </div>
      <a-alert
        :message="description"
        type="info"
        :style="{ margin: '16px' }"
      />
      <a-col>
        <a-form
        :form="form">
          <dynamic-form
            :schema="schema"
            :value="formData"
            @input="handleInput">
          </dynamic-form>
          <a-form-item
            :wrapper-col="{ span: 12, offset: 7 }"
          >
            <a-button type="primary" :disabled="!canSubmit || !!visibilityError" @click="handleSubmit">Submit</a-button>
            <a-modal
              v-model="showSubmitOK"
              title="Submit success!"
              ok-text="Go detail"
              cancel-text="Submit another"
              @ok="gotoTicketDetail"
              @cancel="showSubmitOK = false"
            >
              <p>Ticket: {{submitResponse.ticket.title}}, id: {{submitResponse.ticket.id}}</p>
              <p>You can stay here to submit another one</p>
              <p>Or check the ticket result now.</p>
            </a-modal>
          </a-form-item>
        </a-form>
      </a-col>
      <h-drawer v-if="$store.getters.isAdmin" :action-definition="actionDefinition"></h-drawer>
    </a-layout>
  </a-spin>

</template>

<script>
import Ajv from 'ajv'
export default {
  name: 'HForm',
  data () {
    return {
      formData: {},
      form: this.$form.createForm(this),
      resultVisible: false,
      canSubmit: true,
      submitResponse: {
        'ticket': 'dummy ticket',
        'id': 0
      },
      submitResult: '',
      resultType: 'success',
      actionDefinition: '',
      spinning: false,
      delayTime: 500,
      showSubmitOK: false,
      formAjv: new Ajv(),
      visibilityValidators: {},
      visibilityError: ''
    }
  },
  computed: {
    actionName () {
      return this.$route.params.action
    },
    name () {
      return this.actionDefinition.name || 'Loading...'
    },
    description () {
      return this.actionDefinition.desc || 'Loading...'
    },
    schema () {
      const formSchema = []
      const aParams = this.actionDefinition.params
      if (aParams === undefined) {
        // in case actionDefinition is not loaded yet
        return formSchema
      }
      for (const [name, param] of Object.entries(aParams)) {
        if (param.immutable) {
          continue
        }
        const fieldDefinition = {}
        // shared property of all types
        fieldDefinition.name = name
        fieldDefinition.visible = this.isFieldVisible(name, param)
        fieldDefinition.required = param.required || false
        fieldDefinition.extra = param.description
        fieldDefinition.default = param.default
        // param.type indicate which widget to use
        if (param.type === 'boolean') {
          fieldDefinition.fieldType = 'CheckBoxInput'
        } else if (param.enum) {
            // SelectInput
            fieldDefinition.fieldType = 'SelectInput'
            fieldDefinition.options = param.enum
            fieldDefinition.multiple = param.type === 'array'
          } else {
            // Normal TextInput
            fieldDefinition.fieldType = 'TextInput'
          }
        formSchema.push(fieldDefinition)
      }
      return formSchema
    }
  },
  watch: {
    '$route' () {
      // reload form when route changes
      this.loadFormDefinition()
      this.clearSubmitResult()
    }
  },

  mounted () {
    this.loadFormDefinition()
  },
  methods: {
    loadFormDefinition () {
      this.spinning = true
      this.resetForm()
      this.$axios.get('/api/action/' + this.actionName).then((response) => {
        this.formDefinitionHandler(response)
          this.handleBackfill(this.$route.query.backfill)
        }
      )
    },
    handleBackfill (backfillNum) {
      if (backfillNum && Number(backfillNum) > 0) {
        const notificationTitle = "Rerun ticket " + backfillNum + " error"
        this.$axios.get('/api/ticket/' + backfillNum).then(
          (response) => {
            const ticketsLen = response.data.tickets.length
            if (ticketsLen === 1) {
              const isTheSameAction = this.$route.path.endsWith(response.data.tickets[0].provider_object)
              const ticket = response.data.tickets[0]
              if (isTheSameAction) {
                this.handleBackfillInput(ticket.params)
              } else {
                this.errorAsNotification(
                  notificationTitle,
                  "The backfill ticket should be the same action ticket, but ticket " + backfillNum + "'s action was: " + ticket.provider_object
                )
              }
            } else {
              this.errorAsNotification(
                "Rerun ticket " + backfillNum + " error",
                "Expect exactly 1 ticket info but got " + ticketsLen + "item(s)"
              )
            }
          }
        ).catch((error) => {
          this.errorAsNotification(
            notificationTitle,
            error.response.data.description
          )
        })
      }
    },
    resetForm () {
      this.form.resetFields()
      const formData = {}
      this.schema.forEach((e) => {
        if (e.visible === false) {
          return
        }
        if (e.default === undefined || e.default === null) {
          //
        } else {
          formData[e.name] = e.default
        }
      })
      this.$nextTick(() => {
        this.handleInput(formData)
      })
    },
    formDefinitionHandler (response) {
      this.actionDefinition = response.data
      this.prepareVisibilityValidators()
      this.resetForm()
      this.spinning = false
    },
    handleSubmit (e) {
      e.preventDefault()
      if (this.visibilityError) {
        return
      }
      this.canSubmit = false
      this.form.validateFields((err, values) => {
        if (!err && values) {
          // validate success, let us proceed.
          const submitURL = '/api/action/' + this.actionName

          const jsonFormData = {}

          for (const name of this.getSubmissionFieldNames()) {
            const data = this.formData[name]
            if (this.isEmptyValue(data)) {
              continue
            }


            const fieldType = this.actionDefinition.params[name].type

            switch (fieldType) {
              case 'array':
                jsonFormData[name] = Array.isArray(data) ? data : [data];
                break;
              case 'integer':
                jsonFormData[name] = parseInt(data);
                break;
              case 'number':
                jsonFormData[name] = Number(data);
                break;
              case 'string':
                jsonFormData[name] = Array.isArray(data) ? data.join(',') : data;
                break;
              default:
                jsonFormData[name] = data;
                break;
            }
          }

          // airflow json schema verify
          if (this.actionDefinition.provider_type === 'airflow' && this.actionDefinition.params_json_schema) {
            let validate
            try {
              validate = this.formAjv.compile(this.actionDefinition.params_json_schema)
            } catch (e) {
              this.$message.error("init json schema failed, please contact sysadmin, " + e)
              return
            }

            const isvalidate = validate(jsonFormData)

            if (!isvalidate) {
              this.submitResult = this.formAjv.errorsText(validate.errors)
              this.resultType = 'error'
              this.resultVisible = true
              this.canSubmit = true
              return
            }
          }

          const options = {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            data: JSON.stringify(jsonFormData),
            url: submitURL
          }
          this.$axios(options).then((response) => {
            this.handleSubmitResult(response)
            this.showSubmitOK = true
          }).catch((error) => {
              this.errorAsNotification("Submit/exec ticket error", error.response.data.detail)
          }).finally(() => {
            this.canSubmit = true
          })
        } else {
          // validate failed, make the form submittable again
          this.canSubmit = true
        }
      })
    },
    handleSubmitResult (response) {
      this.resultVisible = true
      this.submitResponse = response.data
      this.submitResult = response.data.msg
      this.resultType = response.data.msg_level
    },
    clearSubmitResult () {
      this.resultVisible = false
      this.submitResult = ''
      this.resultType = 'success'
    },
    prepareVisibilityValidators () {
      const validators = {}
      this.visibilityError = ''
      for (const [name, param] of Object.entries(this.actionDefinition.params || {})) {
        if (!param.visible_when) {
          continue
        }
        try {
          validators[name] = this.formAjv.compile(param.visible_when)
        } catch (error) {
          this.visibilityError = 'Invalid visibility rule for ' + name + ': ' + error.message
          // eslint-disable-next-line no-console
          console.error(this.visibilityError, { schema: param.visible_when, error })
          this.errorAsNotification('Form configuration error', this.visibilityError)
          break
        }
      }
      this.visibilityValidators = validators
    },
    isFieldVisible (name, param, data = this.formData) {
      if (!param.visible_when) {
        return true
      }
      const validator = this.visibilityValidators[name]
      return validator ? validator(data) : false
    },
    isEmptyValue (value) {
      return value === undefined || value === null || value === '' ||
        (Array.isArray(value) && value.length === 0)
    },
    normalizeFormData (data, clearHidden) {
      const normalized = {}
      for (const [name, value] of Object.entries(data || {})) {
        if (!this.isEmptyValue(value)) {
          normalized[name] = value
        }
      }
      if (!clearHidden || !this.actionDefinition || !this.actionDefinition.params) {
        return normalized
      }

      let changed = true
      while (changed) {
        changed = false
        for (const [name, param] of Object.entries(this.actionDefinition.params)) {
          if (Object.prototype.hasOwnProperty.call(normalized, name) && !this.isFieldVisible(name, param, normalized)) {
            delete normalized[name]
            changed = true
          }
        }
      }
      return normalized
    },
    syncFormFields () {
      const formValues = {}
      const params = this.actionDefinition && this.actionDefinition.params
      if (params) {
        for (const [name, param] of Object.entries(params)) {
          if (!param.immutable) {
            formValues[name] = this.formData[name]
          }
        }
      } else {
        this.schema.forEach((field) => {
          formValues[field.name] = this.formData[field.name]
        })
      }
      this.form.setFieldsValue(formValues)
    },
    handleInput (data) {
      this.formData = this.normalizeFormData(data, true)
      this.syncFormFields()
    },
    handleBackfillInput (data) {
      this.formData = this.normalizeFormData(data, false)
      this.syncFormFields()
      const hiddenValues = Object.keys(this.formData).filter((name) => {
        const param = this.actionDefinition.params[name]
        return param && !param.immutable && !this.isFieldVisible(name, param)
      })
      if (hiddenValues.length) {
        this.errorAsNotification(
          'Backfill parameters need review',
          'Some historical values are hidden by the current form: ' + hiddenValues.join(', ')
        )
      }
    },
    getSubmissionFieldNames () {
      if (this.schema) {
        return this.schema.filter((field) => field.visible !== false).map((field) => field.name)
      }
      return Object.keys(this.actionDefinition.params)
    },
    gotoTicketDetail () {
      this.$router.push({ name: 'ticket-id', params: { id: this.submitResponse.ticket.id }})
    },
    errorAsNotification (title, rawMsg) {
      const msg = rawMsg.length > 300 ? rawMsg.slice(0, 300) + '... ' : rawMsg
      this.$notification.title = rawMsg
      this.$notification.open({
        message: title,
        description: msg,
        duration: 0
      })
    },
  }

}
</script>

<style scoped>

</style>
